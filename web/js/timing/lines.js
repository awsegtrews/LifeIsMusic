// Reads timed lyrics (LRC) and estimates when each word of a line is sung.
import { median } from '../util.js';

const VOWELS = /[aeiouyàáâäèéêëìíîïòóôöùúûüаеєиіїоуюяёэыαεηιουωάέήίόύώ]+/gi;

export function syllables(word) {
  const vowels = (word.match(VOWELS) || []).length;
  if (vowels || !/[^\u0000-\u052f]/.test(word)) return Math.max(1, vowels);
  const kana = (word.match(/[\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const characters = (word.match(/[\u4e00-\u9fff]/g) || []).length;
  return Math.max(1, kana + characters * 1.5 || Math.round(word.length / 2.4));
}

// Time a word takes, in syllables. Short words need a little extra.
export const wordLength = (word) => syllables(word) + 0.35;
export const lineLength = (words) => words.reduce((sum, word) => sum + wordLength(word), 0);

// Japanese, Chinese and Thai are written without spaces.
const UNSPACED = /[\u3040-\u30ff\u4e00-\u9fff\u0e00-\u0e7f]/;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

function splitWords(text) {
  return text.split(/\s+/).flatMap((word) => {
    if (word.length < 4 || !UNSPACED.test(word)) return [word];
    const parts = [];
    for (const { segment, isWordLike } of segmenter.segment(word)) {
      const particle = /^[\u3040-\u309f]$/.test(segment);
      if (!parts.length || (isWordLike && !particle)) parts.push(segment);
      else parts[parts.length - 1] += segment;
    }
    return parts;
  });
}

const trimPunctuation = (word) => word.replace(/^[-–—"“”«(]+|[-–—"“”»),.;:]+$/g, '') || word;

// "raw" keeps punctuation, "words" is what is shown.
export function parseLrc(text, duration) {
  const stamps = [];
  for (const line of text.split('\n')) {
    const content = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, minutes, seconds] of line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) {
      stamps.push({ start: minutes * 60 + +seconds, content });
    }
  }
  stamps.sort((a, b) => a.start - b.start);

  return stamps
    .map(({ start, content }, i) => {
      const raw = [];
      for (const word of splitWords(content)) {
        if (/[\p{L}\p{N}]/u.test(word)) raw.push(word);
        else if (raw.length && word) raw[raw.length - 1] += ',';
      }
      return { start, end: stamps[i + 1]?.start ?? duration, raw, words: raw.map(trimPunctuation) };
    })
    .filter((line) => line.words.length);
}

// Seconds per syllable, at most: for the screen, and for searching. The slower one has no constant bias.
export const PACE_SHOWN = 0.35;
export const PACE_SEARCH = 0.6;

const secondsPerSyllable = (line) => (line.end - line.start) / lineLength(line.raw);

export function songPace(lines, limit) {
  const usual = lines.filter((line) => line.words.length > 1 && line.end - line.start < 9);
  return Math.min(limit, median(usual.map(secondsPerSyllable)) || 0.35);
}

// Spreads the words of each line by syllables.
export const spreadWords = (lines, pace) =>
  lines.map((line) => {
    const step = Math.min(pace, ((line.end - line.start) * 0.92) / lineLength(line.raw));
    let passed = 0;
    const times = line.raw.map((word) => {
      const time = +(line.start + passed * step).toFixed(3);
      passed += wordLength(word);
      return time;
    });
    return { ...line, times };
  });
