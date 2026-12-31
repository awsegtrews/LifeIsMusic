// Heavy matching runs here, so the animation never waits for it.
import { align, timeLyrics } from './align.js';
import { spreadWords } from './lines.js';
import { atTempo, findOffset, findTempo, refineTempo } from './offset.js';
import { estimateLoosely, matchPreview } from './preview.js';
import { compareSounds, heardSounds, indexLyrics } from './sounds.js';

let current = null; // lyrics of the song that is playing
let index = null; // the same as sounds, for one tempo

function soundIndex(tempo) {
  if (index?.tempo !== tempo) index = { tempo, ...indexLyrics(current.lines, current.readings, tempo) };
  return index;
}

// A file with changed speed: find the tempo over the whole song, match the words in the time of the
// original and convert them back.
function timeAtOtherTempo({ entries, duration, takes, tempo }) {
  const lyrics = timeLyrics(entries, duration, null).lines;
  const words = lyrics.flatMap((line) => line.raw.map((word, i) => ({ word, time: line.times[i] })));
  const heard = takes
    .flat()
    .map(({ word, from }) => ({ word, time: from }))
    .sort((a, b) => a.time - b.time);

  let found = null;
  for (let from = 0; heard.length && from < heard.at(-1).time; from += 15) {
    const part = heard.filter((h) => h.time >= from && h.time < from + 30);
    const candidate = findTempo(words, part, tempo);
    if (candidate && (!found || candidate.score > found.score)) found = candidate;
  }
  if (!found) return null;
  const fit = refineTempo(words, heard, found.tempo, found.offset) || found;

  const toLyrics = (time) => (time + fit.offset) * fit.tempo;
  const toFile = (time) => +(time / fit.tempo - fit.offset).toFixed(3);
  const original = takes.map((take) =>
    take.map(({ word, from, to }) => ({ word, from: toLyrics(from), to: toLyrics(to) }))
  );
  const result = timeLyrics(entries, duration, original);
  for (const line of result.lines) {
    line.start = toFile(line.start);
    line.end = toFile(line.end);
    line.times = line.times.map(toFile);
  }
  return result;
}

const tasks = {
  time: ({ entries, duration, takes }) => timeLyrics(entries, duration, takes),
  timeAtOtherTempo,
  preview: ({ entries, duration, ...options }) => matchPreview(entries, duration, options),

  setLyrics({ lines, readings, pace }) {
    current = { lines: pace ? spreadWords(lines, pace) : estimateLoosely(lines), readings };
    index = null;
  },
  compareSounds: ({ takes, from, to, duration, tempo }) =>
    compareSounds(soundIndex(tempo), heardSounds(takes), from, to, duration),
  compareWords: ({ words, heard, offset, expected, tempo, hint }) => ({
    found: findOffset(atTempo(words, tempo), heard, offset, expected),
    otherTempo: findTempo(words, heard, hint),
  }),
  refineTempo: ({ words, heard, tempo, offset }) => refineTempo(words, heard, tempo, offset),

  // After enough of the song was heard, its words get their real times.
  finalTimes({ lines, takes }) {
    const result = align(lines, takes);
    if (!result || result.share < 0.3 || result.spread > 1.2) return null;
    let next = 0;
    return lines.map((line) => line.raw.map(() => +result.times[next++].toFixed(2)));
  },
};

onmessage = ({ data: { id, task, args } }) => {
  try {
    postMessage({ id, result: tasks[task](args) });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
