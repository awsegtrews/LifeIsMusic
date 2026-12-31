// Gives every word its own time: lyrics from the database are matched with what macOS heard in the song.
import { median } from '../util.js';
import { PACE_SHOWN, lineLength, parseLrc, songPace, wordLength } from './lines.js';

const plain = (word) => word.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

function editDistance(a, b) {
  const row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] !== b[j - 1]));
      diagonal = above;
    }
  }
  return row[b.length];
}

const similarity = (a, b) => (a === b ? 1 : 1 - editDistance(a, b) / Math.max(a.length, b.length, 1));

// Recognition may return several words as one piece.
const splitHeard = (pieces) =>
  pieces
    .flatMap(({ word, from, to }) => {
      const parts = word.trim().split(/\s+/).filter(Boolean);
      const step = (to - from) / parts.length;
      return parts.map((part, i) => ({ word: plain(part), from: from + step * i, to: from + step * (i + 1) }));
    })
    .filter((item) => item.word);

// Longest common subsequence with fuzzy matches. Returns index in words -> heard word.
function matchSequences(words, heard, maxDistance) {
  const n = words.length;
  const m = heard.length;
  const MATCH = 1, SKIP_WORD = 2, SKIP_HEARD = 3;
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const word = words[i - 1];
      const other = heard[j - 1];
      const alike = Math.abs(other.from - word.time) > maxDistance ? 0 : similarity(word.word, other.word);
      const matched = alike > 0.55 ? score[i - 1][j - 1] + alike * (word.word.length > 2 ? 1.2 : 0.8) : -1;
      const best = Math.max(matched, score[i - 1][j], score[i][j - 1]);
      score[i][j] = best;
      move[i][j] = best === matched ? MATCH : best === score[i - 1][j] ? SKIP_WORD : SKIP_HEARD;
    }
  }
  const result = new Map();
  let i = n;
  let j = m;
  while (i && j) {
    if (move[i][j] === MATCH) result.set(--i, heard[--j]);
    else if (move[i][j] === SKIP_WORD) i--;
    else j--;
  }
  return result;
}

// First estimate, from syllables alone.
function estimate(lines) {
  const pace = songPace(lines, PACE_SHOWN);
  return lines.flatMap((line, lineIndex) => {
    const step = Math.min(pace, ((line.end - line.start) * 0.92) / lineLength(line.words));
    let passed = 0;
    return line.words.map((raw, indexInLine) => {
      const time = line.start + passed * step;
      passed += wordLength(raw);
      return { word: plain(raw), raw, line: lineIndex, indexInLine, time, step, heardAt: null, heardTo: null };
    });
  });
}

// Keeps the longest run of heard words whose times go up.
function dropOutOfOrder(words) {
  const heard = words.filter((w) => w.heardAt != null);
  const length = Array(heard.length).fill(1);
  const previous = Array(heard.length).fill(-1);
  for (let i = 0; i < heard.length; i++) {
    for (let j = Math.max(0, i - 60); j < i; j++) {
      if (heard[j].heardAt < heard[i].heardAt - 0.03 && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
  }
  const keep = new Set();
  for (let i = length.indexOf(Math.max(...length)); i >= 0; i = previous[i]) keep.add(heard[i]);
  for (const word of heard) if (!keep.has(word)) word.heardAt = null;
}

// Places the words nobody heard between their neighbours, by syllables.
function fillGaps(words, lineShift) {
  const times = words.map((w) => w.heardAt);
  for (let i = 0; i < words.length; i++) {
    if (times[i] != null) continue;
    const word = words[i];
    let next = i;
    while (next < words.length && times[next] == null && words[next].line === word.line) next++;

    const gap = lineLength(words.slice(i, next).map((w) => w.raw));
    const followsInLine = i > 0 && words[i - 1].line === word.line;
    const before = followsInLine ? wordLength(words[i - 1].raw) : 0;
    const previousTime = i ? times[i - 1] : 0;
    let start = followsInLine ? previousTime : Math.max(previousTime + 0.12, word.time + lineShift[word.line]);
    let step;
    if (words[next]?.line === word.line) {
      const nextTime = times[next];
      if (!followsInLine) {
        const latest = Math.min(start, nextTime - gap * 0.16);
        start = Math.max(previousTime + 0.12, latest, nextTime - gap * word.step * 1.15);
      }
      step = (nextTime - start) / (before + gap);
    } else {
      const later = times.findIndex((time, k) => k >= next && time != null);
      const limit = (later < 0 ? Infinity : times[later]) - 0.1;
      step = Math.min(word.step * 1.1, (limit - start) / (before + gap));
    }
    let time = start + before * step;
    for (let k = i; k < next; k++) {
      times[k] = time;
      time += wordLength(words[k].raw) * step;
    }
    i = next - 1;
  }
  return times;
}

// If words end up on top of each other, one of the heard times next to them is wrong.
function findSuspect(words, times, lineShift) {
  const doubt = (word, line) =>
    word && Math.abs(word.line - line) < 2 ? Math.abs(word.heardAt - word.time - lineShift[word.line]) : -1;
  for (let i = 1; i < times.length; i++) {
    if (times[i] - times[i - 1] >= 0.12) continue;
    if (words[i].heardAt != null && words[i - 1].heardAt != null) continue;
    const before = words.slice(0, i).findLast((w) => w.heardAt != null);
    const after = words.slice(i).find((w) => w.heardAt != null);
    const doubtBefore = doubt(before, words[i].line);
    const doubtAfter = doubt(after, words[i].line);
    if (Math.max(doubtBefore, doubtAfter) > 0.12) return doubtBefore > doubtAfter ? before : after;
  }
  return null;
}

// "takes" are several recognitions of the same song: full mix, voice band and centre channel.
export function align(lines, takes) {
  const words = estimate(lines);
  const heard = takes.map(splitHeard);
  let shift = 0;
  for (const maxDistance of [7, 3]) {
    const expected = words.map((w) => ({ word: w.word, time: w.time + shift }));
    const matches = heard.map((list) => matchSequences(expected, list, maxDistance));
    words.forEach((word, i) => {
      const found = matches.map((match) => match.get(i)).filter(Boolean);
      const starts = found.map((f) => f.from).sort((a, b) => a - b);
      word.heardAt = starts.length ? starts[starts.length >> 1] : null;
      word.heardTo = found.length ? median(found.map((f) => f.to)) : null;
    });
    const shifts = words.filter((w) => w.heardAt != null).map((w) => w.heardAt - w.time);
    if (!shifts.length) return null;
    shift = median(shifts);
  }

  // Each line has its own shift. Words far from it were matched by mistake.
  const lineShift = lines.map((_, i) => {
    const near = words.filter((w) => w.heardAt != null && Math.abs(w.line - i) <= 3);
    return near.length > 3 ? median(near.map((w) => w.heardAt - w.time)) : shift;
  });
  for (const word of words) {
    if (word.heardAt == null) continue;
    const error = word.heardAt - word.time - lineShift[word.line];
    if (Math.abs(error) > 1.3 || (word.heardTo - word.heardAt > 1.2 && error < -0.5)) word.heardAt = null;
  }
  dropOutOfOrder(words);

  let times;
  for (let attempt = 0; attempt < 40; attempt++) {
    times = fillGaps(words, lineShift);
    const suspect = findSuspect(words, times, lineShift);
    if (!suspect) break;
    suspect.heardAt = null;
  }
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + 0.09);

  const firstWords = words.filter((w) => w.indexInLine === 0 && w.heardAt != null);
  const lineErrors = firstWords.map((w) => w.heardAt - lines[w.line].start);
  const offset = lineErrors.length ? median(lineErrors) : 0;
  return {
    times,
    words,
    offset,
    spread: lineErrors.length ? median(lineErrors.map((e) => Math.abs(e - offset))) : 9,
    share: words.filter((w) => w.heardAt != null).length / words.length,
  };
}

// Picks the best of several database entries and returns lines with a time for every word.
export function timeLyrics(entries, duration, takes) {
  const candidates = entries
    .map((entry) => ({ entry, lines: parseLrc(entry.syncedLyrics, duration) }))
    .filter((c) => c.lines.length);
  if (!candidates.length) return { status: 'missing', lines: [] };

  const usualStart = median(candidates.map((c) => c.lines[0].start));
  let best = null;
  for (const { entry, lines } of candidates) {
    const result = takes && align(lines, takes);
    const good = result && result.share > 0.25 && result.spread < 2.5;
    const score = good
      ? 10 + result.share * 2 - result.spread - Math.abs(result.offset) * 0.05
      : -Math.abs(entry.duration - duration) * 0.3 - Math.abs(lines[0].start - usualStart) * 0.4;
    if (!best || score > best.score) best = { score, lines, result: good ? result : null };
  }

  const { result } = best;
  const times = result ? result.times : estimate(best.lines).map((w) => w.time);
  let next = 0;
  const lines = best.lines.map(({ start, end, words, raw }) => ({
    start,
    end,
    words,
    raw,
    times: words.map(() => +times[next++].toFixed(3)),
  }));
  if (result) {
    lines.forEach((line, i) => {
      const following = result.words.findIndex((w) => w.line === i + 1);
      line.start = line.times[0];
      line.end = following >= 0 ? result.times[following] : Math.min(duration, line.times.at(-1) + 3);
    });
  }
  return { status: result ? 'song' : 'database', lines };
}
