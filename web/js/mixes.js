// Daily mixes. The mix of the day and the first "similar to" lists are ready at once, everything
// else is collected in the background once a day and shows up as soon as it is done.
import { readStore, writeStore } from './bridge.js';
import {
  artistId, deezer, fromDeezer, playableTracks,
} from './catalog.js';
import { emit } from './events.js';
import { currentLanguage, t } from './i18n.js';
import { library } from './library.js';
import { playableLikes, soundcloud } from './soundcloud.js';
import { state } from './state.js';
import { bestSource } from './tracks.js';
import {
  localDate, normalize, seededRandom, shuffle, trackKey, uniqueTracks, weightedShuffle,
} from './util.js';

const VERSION = 1;

// Deezer genre numbers that have a name in the locales.
const GENRES = [132, 116, 152, 113, 165, 85, 106, 466, 144, 129, 98, 464, 169, 197];
const POPULAR_GENRES = [116, 132, 85, 106, 152];

// Editorial "Top …" playlists of Deezer.
const WORLD_CHART = 3155776842;
const COUNTRY_CHARTS = {
  UA: 1362526495, US: 1313621735, GB: 1111142221, DE: 1111143121, FR: 1109890291, PL: 1266972311,
  ES: 1116190041, IT: 1116187241, BR: 1111141961, CA: 1652248171, NL: 1266971851, TR: 1116189071,
};

// "daily" is { key, day, popular, personal, lists, complete }, a list is { key, section, tracks, … }.
export const mixes = { daily: null, collecting: false, offline: false, country: '' };

let today = localDate();
let run = 0;

const seed = () => parseInt(today.replace(/\D/g, ''), 10) + state.mixSeed * 7919;
const store = () => mixes.daily && writeStore('mixes', mixes.daily);

// ---- taste

// Artists the user likes, the favourite ones first: from what was played, liked and is on the disk.
function favoriteArtists() {
  const artists = new Map();
  const add = (track, weight) => {
    const song = track.source === 'soundcloud' ? track.match : track;
    const key = song && normalize(song.artist);
    if (!key) return;
    const artist = artists.get(key) || { name: song.artist, id: 0, weight: 0 };
    artist.weight += weight;
    artist.id ||= song.artistId;
    artists.set(key, artist);
  };
  state.recent.forEach((track, i) => add(track, (state.plays[track.id] || 1) * 0.96 ** i));
  state.favorites.forEach((track) => add(track, 3));
  library.tracks.forEach((track) => add(track, 0.4));
  soundcloud.profile?.tracks.forEach((track, i) => add(track, 2.5 * 0.985 ** i));
  return [...artists.values()].sort((a, b) => b.weight - a.weight);
}

// ---- order of songs

function limitPerArtist(tracks, limit) {
  const count = {};
  return tracks.filter((track) => {
    const key = normalize(track.artist);
    count[key] = (count[key] || 0) + 1;
    return count[key] <= limit;
  });
}

// Songs of the same artist do not follow each other.
function separateArtists(tracks) {
  const list = [...tracks];
  for (let i = 1; i < list.length; i++) {
    if (list[i].artist !== list[i - 1].artist) continue;
    const other = list.findIndex((track, k) => k > i && track.artist !== list[i - 1].artist);
    if (other > 0) [list[i], list[other]] = [list[other], list[i]];
  }
  return list;
}

const radios = new Map();
async function artistRadio(id) {
  if (!radios.has(id)) {
    if (radios.size > 40) radios.clear();
    radios.set(id, playableTracks(await deezer(`/artist/${id}/radio?limit=40`)));
  }
  return radios.get(id);
}

// ---- first part: the mix of the day

async function radiosOf(artists) {
  const found = [];
  for (const artist of artists) {
    try {
      const id = await artistId(artist);
      const tracks = id ? await artistRadio(id) : [];
      if (tracks.length > 5) found.push({ id, name: artist.name, tracks });
    } catch {
      // Without this artist the mix is still fine.
    }
  }
  return found;
}

// With one or two known artists the mix would be monotonous, so similar ones are added.
async function addRelated(found, artists) {
  const known = new Set(artists.map((artist) => normalize(artist.name)));
  try {
    const { data = [] } = await deezer(`/artist/${await artistId(artists[0])}/related?limit=8`);
    for (const artist of data) {
      if (found.length > 2) break;
      if (known.has(normalize(artist.name))) continue;
      const tracks = await artistRadio(artist.id);
      if (tracks.length > 5) found.push({ id: artist.id, name: artist.name, tracks });
    }
  } catch {
    // Not important.
  }
}

async function buildDailyMix() {
  const random = seededRandom(seed());
  const artists = weightedShuffle(favoriteArtists().slice(0, 40), random, (a) => a.weight).slice(0, 6);
  const key = [today, soundcloud.profile?.id || '', state.mixSeed].join('|');

  const saved = await readStore('mixes');
  if (saved?.version === VERSION && saved.key === key && (saved.personal || !artists.length)) {
    saved.day = saved.day.map(bestSource);
    saved.popular = saved.popular.map(bestSource);
    for (const list of saved.lists) list.tracks = list.tracks.map(bestSource);
    mixes.daily = saved;
    return;
  }

  const popular = playableTracks(await deezer('/chart/0/tracks?limit=50'));
  const found = await radiosOf(artists);
  if (found.length && found.length < 3) await addRelated(found, artists);

  let day = shuffle(popular, random).slice(0, 30);
  if (found.length) {
    const familiar = [
      ...state.recent.slice(0, 40),
      ...(soundcloud.profile?.tracks || []).map((track) => track.match).filter(Boolean),
    ];
    const heard = new Set(familiar.map(trackKey));
    const share = Math.ceil(44 / found.length);
    const candidates = found.flatMap((artist) => shuffle(artist.tracks, random).slice(0, share));
    const fresh = shuffle(uniqueTracks(candidates), random).filter((track) => !heard.has(trackKey(track)));
    day = separateArtists(fresh.slice(0, 30));
  }

  mixes.daily = {
    version: VERSION,
    key,
    day,
    popular,
    personal: found.length > 0,
    lists: found.map((artist) => ({
      key: 'artist-' + artist.id,
      section: 'similar',
      name: artist.name,
      tracks: separateArtists(artist.tracks),
    })),
    complete: false,
  };
  store();
}

// ---- second part, in the background

// Runs a task for every item, a few at a time. Failed ones are left out.
async function forEach(items, task, isActive, parallel = 3) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length && isActive()) {
      const i = next++;
      try {
        results[i] = await task(items[i], i);
      } catch {
        // No connection for a moment, or the artist has no such page.
      }
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  return results.filter((result) => result != null);
}

const daysAgo = (days) => localDate(new Date(Date.now() - days * 86400000));

const catalogId = (track) =>
  track.source === 'soundcloud' ? track.match?.id : track.source === 'catalog' ? track.id : null;

class Collector {
  constructor(daily) {
    this.daily = daily;
    this.run = ++run;
    this.random = seededRandom(seed() + 13);
    this.taste = favoriteArtists();
    this.artists = this.taste.slice(0, 18);
  }

  isActive = () => mixes.daily === this.daily && this.run === run;

  each(items, task, parallel) {
    return forEach(items, task, this.isActive, parallel);
  }

  inSection(section) {
    return this.daily.lists.filter((list) => list.section === section);
  }

  add(key, section, tracks, { max = 30, min = 10, ...details } = {}) {
    const chosen = separateArtists(uniqueTracks(tracks).slice(0, max));
    if (!this.isActive() || chosen.length < min) return;
    const list = { key, section, tracks: chosen, ...details };
    const index = this.daily.lists.findIndex((other) => other.key === key);
    if (index < 0) this.daily.lists.push(list);
    else this.daily.lists[index] = list;
    emit('mixes');
  }

  async collect() {
    await this.each(this.artists, artistId);
    const steps = [
      this.addCharts, this.readAlbums, this.addNewReleases, this.addDiscoveries, this.addSimilar,
      this.addArtistPhotos, this.addGenres, this.addGenreCharts, this.addMoods,
    ];
    for (const step of steps) {
      if (!this.isActive()) return;
      await step.call(this);
    }
    if (!this.isActive()) return;
    this.daily.complete = true;
    store();
  }

  async addCharts() {
    const charts = [['chart-world', WORLD_CHART]];
    const countries = new Set([mixes.country, currentLanguage() === 'uk' ? 'UA' : '']);
    for (const country of countries) {
      if (COUNTRY_CHARTS[country]) charts.unshift(['chart-' + country, COUNTRY_CHARTS[country]]);
    }
    await this.each(charts, async ([key, playlist]) => {
      const answer = await deezer(`/playlist/${playlist}/tracks?limit=100`);
      this.add(key, 'now', playableTracks(answer), { max: 100 });
    });
  }

  // The albums of an artist tell both the genre and what is new.
  async readAlbums() {
    await this.each(this.artists.filter((artist) => artist.id), async (artist) => {
      artist.albums = (await deezer(`/artist/${artist.id}/albums?limit=50`)).data || [];
      const count = {};
      for (const { genre_id: genre } of artist.albums) {
        if (GENRES.includes(genre)) count[genre] = (count[genre] || 0) + 1;
      }
      artist.genre = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
    });
  }

  async addNewReleases() {
    const newestFirst = (a, b) => b.release_date.localeCompare(a.release_date);
    const since = daysAgo(150);
    const albums = this.artists
      .flatMap((artist) =>
        (artist.albums || [])
          .filter((a) => a.release_date > since && a.release_date <= today && a.record_type !== 'compile')
          .sort(newestFirst)
          .slice(0, 2)
      )
      .sort(newestFirst)
      .slice(0, 20);

    const tracks = await this.each(albums, async (album) => {
      const { data = [] } = await deezer(`/album/${album.id}/tracks?limit=40`);
      return data
        .filter((item) => item.id && item.title)
        .sort((a, b) => (b.rank || 0) - (a.rank || 0))
        .slice(0, album.record_type === 'single' ? 1 : 3)
        .map((item) =>
          bestSource({ ...fromDeezer(item), album: album.title, cover: album.md5_image || item.md5_image })
        );
    });
    this.add('new', 'you', tracks.flat(), { min: 5, max: 40 });
  }

  // Artists that fans of the user's favourites like, but the user does not have yet.
  async addDiscoveries() {
    const known = new Set(this.taste.map((artist) => normalize(artist.name)));
    const candidates = new Map();
    await this.each(this.artists.filter((artist) => artist.id), async (artist) => {
      const { data = [] } = await deezer(`/artist/${artist.id}/related?limit=12`);
      artist.related = data.slice(0, 3).map((other) => other.id);
      for (const other of data) {
        if (known.has(normalize(other.name))) continue;
        const candidate = candidates.get(other.id) || { id: other.id, weight: 0 };
        candidate.weight += Math.sqrt(artist.weight);
        candidates.set(other.id, candidate);
      }
    });
    const chosen = weightedShuffle([...candidates.values()], this.random, (a) => a.weight).slice(0, 16);
    const tracks = await this.each(chosen, async ({ id }) =>
      shuffle(playableTracks(await deezer(`/artist/${id}/top?limit=5`)), this.random).slice(0, 2)
    );
    this.add('discover', 'you', shuffle(tracks.flat(), this.random), { max: 32 });
  }

  async addSimilar() {
    const present = new Set(this.inSection('similar').map((list) => list.key));
    const others = weightedShuffle(this.taste.slice(0, 40), this.random, (a) => a.weight)
      .filter((artist) => !present.has('artist-' + artist.id))
      .slice(0, 14);
    await this.each(others, async (artist) => {
      const id = await artistId(artist);
      if (!id || this.inSection('similar').length >= 12) return;
      this.add('artist-' + id, 'similar', await artistRadio(id), { max: 40, name: artist.name });
    });
  }

  async addArtistPhotos() {
    const lists = this.inSection('similar').filter((list) => !list.photo);
    await this.each(lists, async (list) => {
      const artist = await deezer('/artist/' + list.key.split('-')[1]);
      list.photo = artist.picture_big?.match(/artist\/([0-9a-f]{32})\//)?.[1];
      emit('mixes');
    });
  }

  async addGenres() {
    const genres = {};
    for (const artist of this.artists) {
      if (!artist.genre) continue;
      const genre = (genres[artist.genre] ??= { id: artist.genre, weight: 0, artists: [] });
      genre.weight += artist.weight;
      genre.artists.push(artist);
    }
    this.genres = Object.values(genres)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 6);

    await this.each(this.genres, async (genre) => {
      const ids = genre.artists.slice(0, 5).map((artist) => artist.id);
      if (ids.length < 4) {
        ids.push(...genre.artists.flatMap((artist) => artist.related || []).slice(0, 5 - ids.length));
      }
      const tracks = [];
      for (const id of ids) {
        tracks.push(...shuffle(await artistRadio(id), this.random).slice(0, Math.ceil(80 / ids.length)));
      }
      // Songs that are not in "similar to" yet go first.
      const used = new Set(this.inSection('similar').flatMap((list) => list.tracks).map((track) => track.id));
      const mixed = shuffle(tracks, this.random);
      const ordered = [...mixed.filter((x) => !used.has(x.id)), ...mixed.filter((x) => used.has(x.id))];
      this.add('genre-' + genre.id, 'genres', limitPerArtist(ordered, 3));
    }, 2);
  }

  async addGenreCharts() {
    const genres = [...new Set([...this.genres.map((genre) => +genre.id), ...POPULAR_GENRES])];
    await this.each(genres.slice(0, this.daily.personal ? 3 : 6), async (genre) => {
      const tracks = playableTracks(await deezer(`/chart/${genre}/tracks?limit=50`));
      this.add('chart-' + genre, 'now', tracks, { max: 50 });
    });
  }

  // Tempo, loudness and year are only given for single songs, so they are remembered.
  async addMoods() {
    const facts = (await readStore('song-facts')) || {};
    const songs = uniqueTracks([
      ...this.daily.day,
      ...this.daily.lists.filter((list) => list.section !== 'now').flatMap((list) => list.tracks),
    ]).filter(catalogId);
    const unknown = shuffle(songs.filter((track) => !facts[catalogId(track)]), this.random).slice(0, 260);

    if (!unknown.length) this.sortByMood(songs, facts);
    let done = 0;
    await this.each(unknown, async (track) => {
      const id = catalogId(track);
      const info = await deezer('/track/' + id.slice(2));
      facts[id] = [Math.round(info.bpm || 0), info.gain ?? -9, +(info.release_date || '0').slice(0, 4)];
      done++;
      if (done % 90 === 0 || done === unknown.length) this.sortByMood(songs, facts);
    });
    if (!this.isActive()) return;
    const ids = Object.keys(facts);
    for (const id of ids.slice(0, Math.max(0, ids.length - 4000))) delete facts[id];
    writeStore('song-facts', facts);
  }

  sortByMood(songs, facts) {
    const known = shuffle(songs, this.random)
      .filter((track) => facts[catalogId(track)])
      .map((track) => {
        const [tempo, gain, year] = facts[catalogId(track)];
        return { track, tempo, gain, year };
      });
    const select = (test, limit) => limitPerArtist(known.filter(test).map((song) => song.track), limit);

    this.add('gym', 'you', select((s) => s.tempo >= 118 && s.tempo <= 182 && s.gain >= -8.5, 2), { min: 12 });
    this.add('quiet', 'you', select((s) => s.gain <= -10 && s.tempo <= 116, 2), { min: 12 });

    const decadeOf = ({ year }) => (year < 1950 ? null : year < 1990 ? 1980 : Math.floor(year / 10) * 10);
    for (const decade of new Set(known.map(decadeOf))) {
      if (decade) this.add('decade-' + decade, 'you', select((s) => decadeOf(s) === decade, 3), { min: 14 });
    }
  }
}

async function collectRest() {
  const { daily } = mixes;
  if (!daily || daily.complete) return;
  const collector = new Collector(daily);
  mixes.collecting = true;
  emit('mixes');
  try {
    await collector.collect();
  } catch (error) {
    console.error('mixes', error);
  } finally {
    if (collector.run === run) {
      mixes.collecting = false;
      emit('mixes');
    }
  }
}

export async function loadMixes() {
  mixes.daily = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await buildDailyMix();
      mixes.offline = false;
      break;
    } catch {
      mixes.offline = true;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  emit('mixes');
  collectRest();
}

export function shuffleMixes() {
  state.mixSeed++;
  loadMixes();
}

// The app may run for days, so new mixes are made at midnight.
export function watchMidnight() {
  setInterval(() => {
    if (localDate() === today || !mixes.daily) return;
    today = localDate();
    loadMixes();
  }, 60000);
}

// ---- what is shown

export function mixTitle(list) {
  const [kind, value] = list.key.split('-');
  switch (kind) {
    case 'day':
      return t('mixes.days')[new Date().getDay()];
    case 'artist':
      return list.name;
    case 'genre':
      return t('genres.' + value).yours;
    case 'chart':
      return /^\d/.test(value) ? t('genres.' + value).chart : t('charts.' + value);
    case 'decade':
      return t('decades.' + value);
    default:
      return t('mixes.' + kind);
  }
}

export const fullMixTitle = (list) =>
  list.section === 'similar' ? t('mixes.similarTo', { artist: list.name }) : mixTitle(list);

export const songCount = (count) => t('songs', { count });

// Lists made of the user's own data are put together here, because they change with every song.
export function mixSections() {
  const { daily } = mixes;
  if (!daily) return [];
  const section = (name) => daily.lists.filter((list) => list.section === name);
  const one = (key) => daily.lists.filter((list) => list.key === key);

  const likes = playableLikes();
  const played = new Set(state.recent.slice(0, 25).map((track) => normalize(track.title)));
  const older = [...likes.slice(12), ...state.recent.slice(30).map(bestSource)];
  const forgotten = shuffle(
    uniqueTracks(older).filter((track) => !played.has(normalize(track.title))),
    seededRandom(seed() + 5)
  ).slice(0, 30);
  const often = state.recent
    .filter((track) => state.plays[track.id] > 1)
    .sort((a, b) => state.plays[b.id] - state.plays[a.id])
    .slice(0, 30)
    .map(bestSource);
  const decades = section('you')
    .filter((list) => list.key.startsWith('decade-'))
    .sort((a, b) => b.key.localeCompare(a.key));

  const you = [
    {
      key: 'day',
      tracks: daily.day,
      subtitle: t(daily.personal ? 'mixes.personal' : 'mixes.notPersonal', { songs: songCount(daily.day.length) }),
    },
    ...one('new'),
    ...one('discover'),
  ];
  if (likes.length) {
    you.push({
      key: 'soundcloud',
      tracks: likes,
      opens: 'soundcloud',
      subtitle: t('likes', { count: likes.length }),
    });
  }
  if (forgotten.length > 9) you.push({ key: 'forgotten', tracks: forgotten });
  if (often.length > 5) you.push({ key: 'often', tracks: often });
  you.push(...one('gym'), ...one('quiet'), ...decades);
  if (state.favorites.length > 4) {
    you.push({ key: 'favorites', tracks: state.favorites.map(bestSource), opens: 'favorites' });
  }
  if (library.tracks.length > 4) you.push({ key: 'files', tracks: library.tracks, opens: 'files' });

  return [
    { name: 'you', lists: you },
    { name: 'genres', lists: section('genres') },
    { name: 'similar', lists: section('similar').slice(0, 12) },
    { name: 'now', lists: [{ key: 'popular', tracks: daily.popular }, ...section('now')] },
  ].filter(({ lists }) => lists.length);
}

export const allMixes = () => mixSections().flatMap((section) => section.lists);
export const findMix = (key) => allMixes().find((list) => list.key === key);
