// Which YouTube video plays a song of the catalogue: the one used before, then a search with the
// user's own key, then the open Wikidata database. If nothing helps, the user picks one by hand.
import { fetchJson, native } from '../bridge.js';
import { emit } from '../events.js';
import { saveState, state } from '../state.js';
import { normalize, plainTitle } from '../util.js';

export const youtube = { hasKey: false };

const MUSIC_VIDEO = 'P1651'; // Wikidata property "YouTube video ID"
const wikidata = (query) => fetchJson('https://www.wikidata.org/w/api.php?format=json&' + query);

async function findInWikidata(track) {
  const title = plainTitle(track.title);
  const words = encodeURIComponent(`${title} ${plainTitle(track.artist)} haswbstatement:${MUSIC_VIDEO}`);
  const answer = await wikidata(`action=query&list=search&srlimit=8&srsearch=${words}`);
  const ids = (answer.query?.search || []).map((hit) => hit.title);
  if (!ids.length) return null;

  const { entities = {} } = await wikidata(
    `action=wbgetentities&props=claims|labels|descriptions&languages=en|uk&ids=${ids.join('|')}`
  );
  const values = (texts) => Object.values(texts || {}).map((text) => normalize(text.value));
  for (const id of ids) {
    const entity = entities[id];
    if (!entity || !values(entity.labels).includes(normalize(title))) continue;
    if (!values(entity.descriptions).join().includes(normalize(track.artist))) continue;
    const video = entity.claims?.[MUSIC_VIDEO]?.[0]?.mainsnak?.datavalue?.value;
    if (/^[\w-]{11}$/.test(video || '')) return video;
  }
  return null;
}

export function rememberVideo(track, video) {
  if (video) state.videos[track.id] = video;
  else delete state.videos[track.id];
  saveState();
}

export async function findVideo(track) {
  if (state.videos[track.id]) return state.videos[track.id];
  let video = null;
  if (youtube.hasKey) {
    const query = `${plainTitle(track.artist)} ${track.title} audio`;
    video = await native('findVideo', { query, length: track.length }).catch((error) => {
      emit('message', { text: error.message, duration: 6000 });
      return null;
    });
  }
  video ||= await findInWikidata(track).catch(() => null);
  if (video) rememberVideo(track, video);
  return video;
}

export const pickVideo = (track) =>
  native('pickVideo', { query: `${plainTitle(track.artist)} ${plainTitle(track.title)} audio` });
