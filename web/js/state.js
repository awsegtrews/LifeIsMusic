// Everything that is remembered between launches, except the SoundCloud likes and the daily mixes.
import { readStore, writeStore } from './bridge.js';
import { STYLES } from './lyrics/geometry.js';

export const state = {
  language: 'auto',
  style: 'dust',
  spatial: true,
  checkWords: true, // compare lyrics with what is really sung
  learnLanguages: true, // download speech models for the languages of the songs
  recent: [],
  favorites: [],
  plays: {}, // track id -> how many times it was played
  lyricShift: {}, // track id -> seconds, set by hand with [ and ]
  videos: {}, // track id -> YouTube video
  mixSeed: 0, // grows with every "Shuffle mixes"
};

export async function loadState() {
  Object.assign(state, await readStore('state'));
  if (!STYLES.includes(state.style)) state.style = STYLES[0];
}

let timer;
export function saveState() {
  clearTimeout(timer);
  timer = setTimeout(() => writeStore('state', state), 400);
}
