// Likes from a public SoundCloud profile. They are read through the official widget,
// so nobody has to sign in or register an app.
import { deleteStore, fetchJson, native, readStore, writeStore } from './bridge.js';
import { catalogTracks, searchCatalog } from './catalog.js';
import { emit } from './events.js';
import { t } from './i18n.js';
import { state } from './state.js';
import { bestSource, fullLikes, lengthKey } from './tracks.js';
import { normalize } from './util.js';

const REFRESH_AFTER = 12 * 60 * 60 * 1000;

// "profile" is { id, handle, name, updated, tracks }, "progress" is a text while likes are loading.
export const soundcloud = { profile: null, progress: '' };

export const isConnected = () => !!soundcloud.profile;

// ---- links

// Pages every signed-in user sees under the same address, so they do not say whose profile it is.
const COMMON_PAGES = [
  'you', 'discover', 'stream', 'feed', 'search', 'upload', 'charts', 'settings', 'messages',
  'notifications', 'people', 'pages', 'jobs', 'signin', 'logout', 'tags', 'stations', 'library', 'home',
];

const SHORT_LINK = /^(?:https?:\/\/)?(?:on\.soundcloud\.com|soundcloud\.app\.goo\.gl)\/[\w-]+/i;
const PROFILE_LINK = /^(?:https?:\/\/)?(?:(?:www|m)\.)?soundcloud\.com\/([\w-]+)/i;

export const isSoundCloudLink = (text) => SHORT_LINK.test(text) || PROFILE_LINK.test(text);

async function expandLink(link) {
  const [short] = link.match(SHORT_LINK) || [];
  if (!short) return link;
  const url = short.startsWith('http') ? short : 'https://' + short;
  return native('resolveLink', { url: url.replace(/^http:/, 'https:') });
}

// Accepts any link to a profile, a link from the "Share" button, @name and plain name.
export async function readHandle(input) {
  const text = await expandLink(input.trim()).catch(() => {
    throw Error(t('soundcloud.badLink'));
  });
  const handle = (text.match(PROFILE_LINK) || text.match(/^@?([\w-]{2,60})$/))?.[1]?.toLowerCase();
  if (!handle) throw Error(t('soundcloud.badLink'));
  if (COMMON_PAGES.includes(handle)) throw Error(t('soundcloud.commonPage'));
  return handle;
}

const embedInfo = (url) =>
  fetchJson('https://soundcloud.com/oembed?format=json&url=' + encodeURIComponent(url));

// ---- finding the same song in the catalogue

// Song name without the words uploaders like to add.
export const cleanTitle = (title) =>
  String(title)
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(
      /\b(sped|speed) ?up\b|\b(super )?slowed\b|\breverb\b|\bbass( ?boosted)?\b|\bboosted\b|\bnightcore\b|\bhardstyle\b|\bofficial\b|\b(audio|video|lyrics?)\b|\bremaster(ed)?\b|\boriginal\b|\bprod\b.*$|#\S+/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

// Often it is not the artist who uploads a song, so the title says who it is: "X by Y", "Y - X".
// Returns possible [title, artist] pairs, the likely ones first.
export function guessNames(track) {
  const title = cleanTitle(track.title) || track.title;
  const guesses = [];
  const by = title.match(/^(.+?)\s+by\s+(.+)$/i);
  const parts = title.split(/\s+[-–—|]+\s+|\s*\|\|\s*/).filter(Boolean);
  if (by) guesses.push([by[1], by[2]]);
  if (parts.length > 1) {
    const rest = parts.slice(1).join(' ');
    guesses.push([rest, parts[0]], [parts[0], rest]);
  }
  if (track.credit && normalize(track.credit) !== normalize(track.artist)) {
    guesses.push([title, track.credit.split(/,|&/)[0]]);
  }
  guesses.push([title, track.artist], [title, '']);
  return guesses;
}

function sameTitle(found, wanted) {
  if (found === wanted) return true;
  return wanted.length > 4 && (found.startsWith(wanted) || (wanted.startsWith(found) && found.length > 4));
}

const sameArtist = (found, wanted) =>
  wanted.length > 1 &&
  (found === wanted ||
    (wanted.length > 3 && found.length > 3 && (found.includes(wanted) || wanted.includes(found))));

async function findInCatalog(track) {
  const cleaned = normalize(cleanTitle(track.title));
  const known = state.recent.find(
    (item) =>
      item.source === 'catalog' && normalize(item.title) === cleaned && Math.abs(item.length - track.length) <= 3
  );
  if (known) return known;

  const tried = new Set();
  for (const [title, artist] of guessNames(track)) {
    const titleKey = normalize(title);
    const artistKey = normalize(artist);
    const words = title.split(/\s+/).length;
    if (titleKey.length < 2 || tried.has(titleKey + artistKey)) continue;
    tried.add(titleKey + artistKey);
    if (!artist && words < 2) continue;

    const answer = await searchCatalog(`${artist} ${title}`.trim(), 6).catch((error) => {
      if (error.quota) throw error;
      return {};
    });
    const found = catalogTracks(answer).find((item) => {
      const foundTitle = normalize(item.title);
      if (!sameTitle(foundTitle, titleKey)) return false;
      if (artist) return sameArtist(normalize(item.artist), artistKey);
      // Without an artist only the length can confirm a short title.
      const tolerance = words > 2 ? 4 : 2;
      return foundTitle === titleKey && (words > 4 || Math.abs(item.length - track.length) < tolerance);
    });
    if (found) return found;
  }
  return null;
}

// ---- connecting

function indexLikes() {
  fullLikes.clear();
  for (const track of soundcloud.profile?.tracks || []) {
    const { match } = track;
    if (!match || track.policy !== 'ALLOW' || Math.abs(match.length - track.length) > 3) continue;
    fullLikes.set(match.id, track);
    for (const step of [-1, 0, 1]) {
      const key = lengthKey(match, step);
      if (!fullLikes.has(key)) fullLikes.set(key, track);
    }
  }
}

function report(progress) {
  soundcloud.progress = progress;
  emit('soundcloud-progress');
}

async function loadLikes(handle) {
  report(t('soundcloud.lookingUp'));
  const info = await embedInfo('https://soundcloud.com/' + handle).catch((error) => {
    throw Error(t(/404|403/.test(error.message || error) ? 'soundcloud.noProfile' : 'soundcloud.offline'));
  });
  const id = (info.html || '').match(/users(?:%2F|\/)(\d+)/i)?.[1];
  if (!id) throw Error(t('soundcloud.noProfile'));

  report(t('soundcloud.reading'));
  const likes = JSON.parse((await native('soundcloudLikes', { id })) || '[]');
  if (!likes.length) throw Error(t('soundcloud.noLikes'));

  const old = soundcloud.profile?.id === id ? soundcloud.profile.tracks : [];
  const matches = new Map(old.map((track) => [track.id, track.match]));
  const tracks = likes.map((like) => ({
    id: 'sc' + like.id,
    title: like.title,
    artist: like.uploader,
    credit: like.artist,
    album: '',
    length: like.length,
    format: '',
    source: 'soundcloud',
    cover: like.cover,
    policy: like.policy,
    match: matches.get('sc' + like.id),
  }));
  return { id, handle, name: info.author_name || handle, tracks };
}

async function recognizeArtists(tracks, onProgress) {
  const waiting = tracks.filter((track) => track.match === undefined);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < waiting.length) {
      const track = waiting[next++];
      try {
        track.match = await findInCatalog(track);
      } catch {
        // Stays undefined and is tried again next time.
      }
      onProgress(++done, waiting.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

const store = () => writeStore('soundcloud', soundcloud.profile);

let session = 0; // changes when the user disconnects, so that late answers are ignored

// The songs can be played as soon as the list is read. Artists are recognised afterwards.
export async function connect(input) {
  if (soundcloud.progress) return;
  const mine = session;
  try {
    const profile = await loadLikes(await readHandle(input));
    if (mine !== session) return;
    soundcloud.profile = { ...profile, updated: Date.now() };
    indexLikes();
    emit('soundcloud');
    await recognizeArtists(profile.tracks, (done, total) =>
      mine === session && report(t('soundcloud.recognizing', { done, total }))
    );
    if (mine !== session) return;
    indexLikes();
    await store();
  } finally {
    if (mine === session) report('');
  }
  emit('taste');
}

export async function disconnect() {
  session++;
  report('');
  soundcloud.profile = null;
  indexLikes();
  await deleteStore('soundcloud');
  emit('soundcloud');
  emit('taste');
}

export async function restoreSoundCloud() {
  soundcloud.profile = await readStore('soundcloud');
  indexLikes();
  if (soundcloud.profile) emit('soundcloud');
}

export function refreshIfOld() {
  const { profile } = soundcloud;
  if (profile && Date.now() - profile.updated > REFRESH_AFTER) connect(profile.handle).catch(() => {});
}

// What SoundCloud only gives as a short preview is played from another source.
export const playableLikes = () =>
  (soundcloud.profile?.tracks || []).map((track) =>
    track.policy && track.policy !== 'ALLOW' && track.match ? bestSource(track.match) : track
  );

// A single song by its link.
export async function trackByLink(link) {
  const info = await embedInfo(await expandLink(link));
  const id = (info.html || '').match(/tracks(?:%2F|\/)(\d+)/i)?.[1];
  if (!id) return [];
  const artist = info.author_name || '';
  const suffix = ` by ${artist}`;
  const title = String(info.title || '');
  return [
    {
      id: 'sc' + id,
      title: title.endsWith(suffix) ? title.slice(0, -suffix.length) : title,
      artist,
      album: '',
      length: 0,
      format: '',
      source: 'soundcloud',
      cover: info.thumbnail_url || '',
    },
  ];
}
