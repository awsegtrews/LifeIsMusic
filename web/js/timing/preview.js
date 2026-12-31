// The catalogue has an official 30 second preview of most songs. Knowing which second it starts at
// shows how far the database is off before the first word is sung.
import { PACE_SEARCH, PACE_SHOWN, songPace, spreadWords, wordLength } from './lines.js';
import { align, timeLyrics } from './align.js';
import { bestOffset, compareSounds, heardSounds, indexLyrics, noiseLevel } from './sounds.js';

const PREVIEW_STARTS = [47.96, 19.96, -0.04];

// How fast the singer pronounces syllables, in seconds. The right one matches much better.
const PACES = [0.24, 0.3, 0.36, 0.45, 0.6];

// The same timing often appears several times in the database.
function distinctVersions(entries, duration) {
  const versions = new Map();
  for (const entry of entries) {
    const lines = estimateLoosely(timeLyrics([entry], duration, null).lines);
    const key = lines.map((line) => line.start.toFixed(1)).join();
    if (!lines.length) continue;
    if (versions.has(key)) versions.get(key).copies++;
    else versions.set(key, { lines, copies: 1 });
  }
  return [...versions.values()].slice(0, 12);
}

export const estimateLoosely = (lines) => spreadWords(lines, songPace(lines, PACE_SEARCH));

const slowestPace = (lines) =>
  Math.max(
    0,
    ...lines
      .filter((line) => line.raw.length > 1)
      .map((line) => {
        const length = line.raw.slice(0, -1).reduce((sum, word) => sum + wordLength(word), 0);
        return (line.times.at(-1) - line.start) / length;
      })
  );

//   takes       everything heard in the preview, the first "ownTakes" by the model of the song's language
//   original    length of the original recording
export function matchPreview(entries, duration, { takes, ownTakes, readings, original }) {
  const heard = heardSounds(takes);
  if (heard.length < 25) return null;

  let best = null;
  let fromStart = null;
  for (const { lines: loose, copies } of distinctVersions(entries, duration)) {
    const slowest = slowestPace(loose);
    for (const pace of [0, ...PACES.filter((p) => p < slowest)]) {
      const lines = pace ? spreadWords(loose, pace) : loose;
      const lyrics = indexLyrics(lines, readings);
      const noise = noiseLevel(lyrics, heard, duration);
      for (const start of PREVIEW_STARTS) {
        if (start + 25 > original) continue;
        const curve = compareSounds(lyrics, heard, start - 3.6, start + 3.6, duration, noise);
        const found = bestOffset([curve], start);
        if (!found || found.atEdge) continue;
        const offset = found.offset - start;
        const bonus = (1 + 0.03 * Math.min(4, copies - 1)) * (pace ? 1 : 1.03);
        const candidate = {
          start,
          pace,
          lines,
          offset: +offset.toFixed(2),
          score: (found.score - 0.5 * Math.abs(offset)) * bonus,
        };
        if (start < 0) {
          if (found.score > 5 && found.lead > 1 && (!fromStart || candidate.score > fromStart.score)) {
            fromStart = candidate;
          }
          continue;
        }
        // The database is usually off by a fraction of a second, so a small correction needs less proof.
        const convincing =
          (found.score > 3.6 && found.lead > 1) || (Math.abs(offset) <= 0.6 && found.score > 2.2);
        if (convincing && (!best || candidate.score > best.score * 1.02)) best = candidate;
      }
    }
  }
  best ??= fromStart;
  if (!best) return null;

  const shift = best.start + best.offset;
  const own = takes
    .slice(0, ownTakes)
    .map((words) => words.map(({ word, from, to }) => ({ word, from: from + shift, to: to + shift })));
  const lines = spreadWords(best.lines, PACE_SHOWN);
  return { offset: best.offset, pace: best.pace, lines: own.length ? placeHeard(lines, own) : lines };
}

// Lines that were really heard in the preview get their exact times.
function placeHeard(lines, takes) {
  const result = align(lines, takes);
  if (!result) return lines;
  let next = 0;
  return lines.map((line) => {
    const from = next;
    next += line.raw.length;
    const times = result.times.slice(from, next).map((time) => +time.toFixed(2));
    const heard = result.words.slice(from, next).filter((w) => w.heardAt != null).length;
    const enough = heard >= Math.max(2, line.raw.length * 0.6);
    return enough && Math.abs(times[0] - line.start) <= 1.3 ? { ...line, times, start: times[0] } : line;
  });
}
