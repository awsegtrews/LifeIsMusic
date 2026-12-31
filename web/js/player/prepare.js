// Gets everything the lyric stage needs for a song: words with their times and the beats.
// Only this small result is kept on the disk, about 40 KB per song.
import { fetchJson, native, readStore, writeStore } from '../bridge.js';
import { deezer } from '../catalog.js';
import { cleanTitle, guessNames } from '../soundcloud.js';
import { state } from '../state.js';
import { timing } from '../timing/client.js';
import { needsReading } from '../timing/sounds.js';
import { normalize, plainTitle, sleep } from '../util.js';

const VERSION = 1;

const SLOWED = /slow|замедл|уповільн|сповільн/i;
const SPED_UP = /speed|sped|nightcore|ускор|прискор|пришвидш/i;
export const isAltered = (title) => SLOWED.test(title) || SPED_UP.test(title);

// ---- LRCLIB, an open database of timed lyrics

const lrclib = (query) => fetchJson('https://lrclib.net/api/search?' + query);

async function findLyrics({ title, artist, uploader }) {
  const name = plainTitle(title);
  const mainArtist = plainTitle(artist).split(/, | feat\.? | & /)[0];
  const query =
    'track_name=' + encodeURIComponent(name) +
    (uploader ? '' : '&artist_name=' + encodeURIComponent(mainArtist));

  let entries = await lrclib(query).catch(() => sleep(2500).then(() => lrclib(query)));
  if (!uploader && !entries.some((entry) => entry.syncedLyrics)) {
    const more = await lrclib('q=' + encodeURIComponent(`${mainArtist} ${name}`)).catch(() => []);
    entries = entries.concat(more);
  }

  const titleKey = normalize(name);
  const artistKey = normalize(mainArtist);
  const uploaderKey = uploader && normalize(uploader);
  const sameArtist = (entry) => {
    const key = normalize(entry.artistName);
    if (!uploader) return key.includes(artistKey) || artistKey.includes(key);
    // Nobody knows the artist: the uploader has to mention them, or the title has to be long and equal.
    if (key.length > 2 && uploaderKey.includes(key)) return true;
    return normalize(plainTitle(entry.trackName)) === titleKey && name.split(/\s+/).length > 2;
  };
  const seen = new Set();
  return entries
    .filter((entry) => {
      if (!entry?.syncedLyrics || entry.duration <= 20 || seen.has(entry.syncedLyrics)) return false;
      const key = normalize(entry.trackName);
      if (!(key.includes(titleKey) || titleKey.includes(key)) || !sameArtist(entry)) return false;
      seen.add(entry.syncedLyrics);
      return true;
    })
    .map(({ id, duration, syncedLyrics }) => ({ id, duration, syncedLyrics }));
}

const withLength = (entries, length, tolerance) =>
  entries.filter((entry) => Math.abs(entry.duration - length) < tolerance).slice(0, 24);

// Length of the original recording: the one that is most common in the database.
function originalLength(entries, expected) {
  let best = null;
  for (const { duration } of entries) {
    const votes =
      entries.filter((entry) => Math.abs(entry.duration - duration) < 2.5).length +
      (expected && Math.abs(duration - expected) < 4 ? 50 : 0);
    if (!best || votes > best.votes) best = { votes, duration };
  }
  return best?.duration;
}

// ---- help from macOS

export const lyricsText = (lines) =>
  lines.map((line) => line.raw.join(' ')).join(' ').slice(0, 1500);

// How words sound that are written neither in Latin nor in Cyrillic letters.
export async function readingsOf(lines) {
  const words = [...new Set(lines.flatMap((line) => line.raw))].filter(needsReading);
  if (!words.length) return null;
  const readings = await native('readings', { words, text: lyricsText(lines) }).catch(() => null);
  return readings && Object.fromEntries(words.map((word, i) => [word, readings[i]]));
}

const previews = new Map();
function wordsOfPreview(id, text) {
  if (!previews.has(id)) {
    const request = native('transcribePreview', { id, text })
      .then((answer) => answer && JSON.parse(answer))
      .catch(() => null);
    previews.set(id, request);
    if (previews.size > 6) previews.delete(previews.keys().next().value);
  }
  return previews.get(id);
}

// ---- beats

function findBeats(track, catalogId) {
  if (track.source === 'file') return native('beats', { id: track.id }).catch(() => null);
  if (!catalogId) return null;
  return deezer('/track/' + catalogId.slice(2).split('-')[0])
    .then((info) => (info.bpm > 40 ? { tempo: info.bpm } : null))
    .catch(() => null);
}

// Strength of the drums 60 times a second. Without the sound itself it follows the tempo of the song.
export function beatCurve({ beats }, length) {
  if (!beats) return [];
  if (typeof beats === 'string') return Array.from(atob(beats), (c) => c.charCodeAt(0));
  const count = Math.floor(Math.min(900, length + 5) * 60);
  const period = 3600 / beats.tempo;
  return Array.from({ length: count }, (_, i) => {
    const strength = Math.floor(i / period) % 2 ? 0.8 : 1;
    return Math.round(20 + 62 * Math.exp(-(i % period) / 7) * strength);
  });
}

// ---- lyrics

// Title and artist to look for. SoundCloud uploads often need guessing.
function songToFind(track, altered) {
  if (track.source !== 'soundcloud') return { title: track.title, artist: track.artist };
  if (track.match) return { title: track.match.title, artist: track.match.artist };
  const [title, artist] = guessNames(track)[0];
  const uploader = altered && !artist ? [track.title, track.artist, track.credit || ''].join(' ') : '';
  return { title, artist: artist || track.artist, uploader };
}

// Slowed and sped up versions use the lyrics of the original. "tempo" is how many times faster the
// lyrics run than the recording. First it follows from the lengths, later listening corrects it.
function guessTempo(track, original, canListen) {
  const slowed = SLOWED.test(track.title);
  const spedUp = SPED_UP.test(track.title);
  const ratio = track.length / original;
  if (ratio > 0.55 && ratio < 1.82) {
    const plausible =
      (slowed && ratio > 1.01) || (spedUp && ratio < 0.99) || (!slowed && !spedUp && Math.abs(ratio - 1) < 0.3);
    if (plausible) return { tempo: 1 / ratio };
  }
  if (!canListen) return null;
  return { tempo: slowed && !spedUp ? 0.85 : spedUp && !slowed ? 1.2 : 1, tempoIsGuess: true };
}

async function prepareLyrics(track, song, altered, onDraft) {
  const { source, match } = track;
  const isFile = source === 'file';
  const canListen = isFile || state.checkWords;
  const otherLength = source === 'soundcloud' && match && track.length > 0 && Math.abs(match.length - track.length) > 4;

  const all = source === 'archive' ? [] : await findLyrics(song);
  let entries = withLength(all, track.length, isFile ? 8 : 4);
  let length = track.length;
  let speed = null;
  if (!entries.length && all.length && (altered || otherLength)) {
    length = originalLength(all, match && !isAltered(match.title) ? match.length : 0);
    speed = guessTempo(track, length, canListen);
    if (speed) entries = withLength(all, length, 4);
  }
  if (!entries.length) {
    const status = source === 'archive' ? '' : altered || otherLength ? 'missingVersion' : 'missing';
    return { lines: [], status, temporary: all.length > 0 };
  }

  const text = entries[0].syncedLyrics.replace(/\[[^\]]*\]/g, ' ').slice(0, 1500);
  let takes = null;
  if (isFile) {
    const speedUp = speed && Math.abs(speed.tempo - 1) > 0.03 ? 1 / speed.tempo : 1;
    const answer = await native('transcribeFile', { id: track.id, text, speed: speedUp }).catch(() => null);
    takes = answer && JSON.parse(answer);
  }
  if (speed && takes) {
    const result = await timing('timeAtOtherTempo', { entries, duration: length, takes, tempo: speed.tempo });
    if (result?.lines.length) return result;
  }

  const result = await timing('time', { entries, duration: length, takes: speed ? null : takes });

  // The official preview starts at a known second, so it shows how far the database is off.
  const reference = source === 'catalog' ? track : match && !isAltered(match.title) ? match : null;
  const original = source === 'catalog' ? track.originalLength || track.length : match?.length;
  if (!takes && reference && Math.abs(original - length) < 4 && result.lines.length && state.checkWords) {
    onDraft?.(result.lines);
    const heard = await wordsOfPreview(reference.id.slice(2).split('-')[0], text);
    const found =
      heard &&
      (await timing('preview', {
        entries,
        duration: length,
        takes: [...heard.own, ...heard.foreign],
        ownTakes: heard.own.length,
        readings: await readingsOf(result.lines),
        original,
      }));
    if (found) Object.assign(result, found);
  }
  if (!speed) return result;

  if (isFile) {
    // The clock of a file cannot be corrected later, so the times are converted right away.
    for (const line of result.lines) {
      line.start /= speed.tempo;
      line.end /= speed.tempo;
      line.times = line.times.map((time) => +(time / speed.tempo).toFixed(3));
    }
    return { ...result, status: 'approximate' };
  }
  return { ...result, ...speed, tempo: +speed.tempo.toFixed(4), status: 'approximate' };
}

// Returns { lines, status, beats, offset?, pace?, tempo?, tempoIsGuess? }.
// "onDraft" gets the lines from the database while the exact times are still being searched.
export async function prepare(track, onDraft) {
  const key = 'song-' + track.id;
  const saved = await readStore(key);
  if (saved?.version === VERSION) return saved;

  const altered = track.length > 0 && isAltered(track.title);
  const song = songToFind(track, altered);
  if (altered) song.title = cleanTitle(song.title) || song.title;

  const { match } = track;
  const sameLength = match && Math.abs(match.length - track.length) < 4;
  const beats = findBeats(track, track.source === 'catalog' ? track.id : sameLength ? match.id : '');

  let lyrics;
  try {
    lyrics = await prepareLyrics(track, song, altered, onDraft);
  } catch {
    lyrics = { lines: [], status: 'offline', temporary: true };
  }
  const { temporary, ...result } = lyrics;
  const prepared = { version: VERSION, ...result, beats: await beats };
  if (!temporary) writeStore(key, prepared);
  return prepared;
}
