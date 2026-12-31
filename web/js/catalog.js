// Where songs are found: the public Deezer catalogue and the Internet Archive. Neither needs a key.
import { fetchJson } from './bridge.js';
import { t } from './i18n.js';
import { bestSource } from './tracks.js';
import { hashText, sleep } from './util.js';

const REQUEST_GAP = 115; // Deezer allows 50 requests in 5 seconds
const QUOTA_EXCEEDED = 4;
let nextRequest = 0;

export async function deezer(path, attempt = 0) {
  const wait = Math.max(0, nextRequest - Date.now());
  nextRequest = Math.max(Date.now(), nextRequest) + REQUEST_GAP;
  if (wait) await sleep(wait);

  const retry = attempt ? `${path.includes('?') ? '&' : '?'}n=${attempt}` : '';
  const answer = await fetchJson(`https://api.deezer.com${path}${retry}`);
  if (!answer.error) return answer;
  if (answer.error.code === QUOTA_EXCEEDED && attempt < 4) {
    await sleep(1300);
    return deezer(path, attempt + 1);
  }
  const error = Error(t('errors.catalog', { reason: answer.error.message || answer.error.code }));
  error.quota = answer.error.code === QUOTA_EXCEEDED;
  throw error;
}

export const fromDeezer = (item) => ({
  id: 'dz' + item.id,
  title: item.title,
  artist: item.artist?.name || '',
  album: item.album?.title || '',
  length: item.duration,
  format: '',
  source: 'catalog',
  cover: item.album?.md5_image || item.md5_image,
  artistId: item.artist?.id,
});

export const catalogTracks = (answer) =>
  (answer.data || []).filter((item) => item.id && item.title).map(fromDeezer);

export const playableTracks = (answer) => catalogTracks(answer).map(bestSource);

export const searchCatalog = async (query, limit = 60) =>
  deezer(`/search?limit=${limit}&q=${encodeURIComponent(query)}`);

// Catalogue number of an artist, looked up once.
export async function artistId(artist) {
  artist.id ||= (await deezer('/search/artist?limit=1&q=' + encodeURIComponent(artist.name))).data?.[0]?.id;
  return artist.id;
}

// ---- Internet Archive: concerts and free albums in FLAC

export async function searchArchive(query) {
  const text = query.replace(/["\\():]/g, ' ').trim();
  if (!text) return [];
  const filter =
    `(creator:("${text}") OR title:("${text}")) AND format:(Flac) AND ` +
    '(collection:(etree) OR collection:(netlabels)) AND NOT access-restricted-item:(true)';
  const fields = ['identifier', 'title', 'creator', 'date'].map((field) => `&fl[]=${field}`).join('');
  const answer = await fetchJson(
    'https://archive.org/advancedsearch.php?output=json&rows=12&sort[]=downloads+desc' +
      `${fields}&q=${encodeURIComponent(filter)}`
  );
  return answer.response.docs.map((item) => ({ ...item, creator: [].concat(item.creator || '')[0] || '' }));
}

const toSeconds = (text) =>
  /:/.test(text || '') ? text.split(':').reduce((sum, part) => sum * 60 + +part, 0) : +text || 0;

export async function archiveTracks(item) {
  const id = encodeURIComponent(item.identifier);
  const { files = [] } = await fetchJson(`https://archive.org/metadata/${id}`);
  return files
    .filter((file) => /flac/i.test(file.format || '') && /\.flac$/i.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((file) => ({
      id: 'ia' + hashText(item.identifier + file.name),
      title: file.title || file.name.replace(/\.flac$/i, ''),
      artist: item.creator,
      album: item.title,
      length: toSeconds(file.length),
      format: 'FLAC',
      source: 'archive',
      cover: item.identifier,
      url: `https://archive.org/download/${id}/${file.name.split('/').map(encodeURIComponent).join('/')}`,
    }));
}
