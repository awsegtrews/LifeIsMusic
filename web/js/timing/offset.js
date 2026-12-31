// Finds where in the lyrics the words are that were just heard.
//   offset   time in the lyrics minus time in the recording
//   tempo    how many times faster the lyrics run than the recording. A slowed version is below 1.
//            time in the lyrics = (time in the recording + offset) * tempo
// "words" are the lyrics as { word, time }, "heard" is speech recognition as { word, time }.

const key = (word) =>
  String(word)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/(in)$/, 'ing');

const heardMoments = (heard) =>
  new Set(heard.filter((h) => key(h.word).length > 1).map((h) => Math.round(h.time * 2))).size || 1;

function groupBy(items, keyOf, valueOf) {
  const groups = new Map();
  for (const item of items) {
    const k = keyOf(item);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(valueOf(item));
  }
  return groups;
}

// The right offset explains many different words at once, a wrong one only one or two.
export function findOffset(words, heard, current, expected) {
  const positions = groupBy(words.map((w, i) => ({ k: key(w.word), i })).filter((w) => w.k), (w) => w.k, (w) => w.i);
  const pairs = [];
  for (const item of heard) {
    const k = key(item.word);
    const places = positions.get(k);
    if (!places) continue;
    const weight = (k.length < 3 ? 0.35 : k.length < 4 ? 0.65 : 1) / Math.sqrt(places.length);
    for (const place of places) {
      const offset = words[place].time - item.time;
      if (Math.abs(offset) < 120) pairs.push({ offset, weight, moment: Math.round(item.time * 2), place });
    }
  }
  if (pairs.length < 4) return null;
  pairs.sort((a, b) => a.offset - b.offset);

  const range = 1.1;
  const windows = [];
  let low = 0;
  for (let i = 0; i < pairs.length; i++) {
    while (pairs[low].offset < pairs[i].offset - range) low++;
    if (i && pairs[i].offset - pairs[i - 1].offset < 0.05 && i < pairs.length - 1) continue;
    // One heard word and one word of the lyrics count only once.
    const moments = new Map();
    const places = new Set();
    let score = 0;
    for (let j = low; j <= i; j++) {
      const pair = pairs[j];
      if (places.has(pair.place)) continue;
      const known = moments.get(pair.moment) || 0;
      if (pair.weight > known) {
        score += pair.weight - known;
        moments.set(pair.moment, pair.weight);
        places.add(pair.place);
      }
    }
    windows.push({ score, count: places.size, low, high: i, offset: (pairs[low].offset + pairs[i].offset) / 2 });
  }
  windows.sort((a, b) => b.score - a.score);

  let best = windows[0];
  // Songs repeat their lines, so many places fit. The one we expect wins if it is nearly as good.
  let familiar = null;
  if (current != null) familiar = windows.find((w) => Math.abs(w.offset - current) < 1);
  else if (expected != null) familiar = windows.find((w) => Math.abs(w.offset - expected) < 3);
  if (familiar && familiar.score >= best.score * 0.72) best = familiar;
  const rival = windows.find((w) => Math.abs(w.offset - best.offset) > 2.5);
  if (best.count < 4 || best.score < 2) return null;
  if (rival && rival !== best && best.score < rival.score * 1.25 && best !== familiar) return null;

  // Weighted median of the window.
  const members = pairs.slice(best.low, best.high + 1);
  const total = members.reduce((sum, p) => sum + p.weight, 0);
  let passed = 0;
  for (const pair of members) {
    passed += pair.weight;
    if (passed >= total / 2) {
      return {
        offset: +pair.offset.toFixed(2),
        count: best.count,
        share: best.score / heardMoments(heard),
        score: +best.score.toFixed(2),
      };
    }
  }
  return null;
}

// A first large offset needs many matches. Later jumps must be confirmed by the next excerpt,
// because choruses are alike and one excerpt is easy to confuse.
export function isTrusted(found, current, previous) {
  if (!found) return false;
  if (Math.abs(found.offset - (current ?? 0)) < 1.5 && (current != null || found.share > 0.09)) return true;
  if (found.share <= 0.11) return false;
  return (
    (current == null && found.count >= 9) || (!!previous && Math.abs(previous.offset - found.offset) < 1)
  );
}

// Segments { time, offset, count }: from which second of the recording which offset holds.
export function addSegment(segments, from, to, offset) {
  const known = [...segments].reverse().find((s) => s.time <= from + 0.01) || segments[0];
  if (known && Math.abs(known.offset - offset) < 0.6) {
    known.count = (known.count || 1) + 1;
    known.offset = +(known.offset + (offset - known.offset) / Math.min(known.count, 3)).toFixed(3);
    return segments.filter((s) => s === known || s.time <= from || s.time > to);
  }
  const rest = segments.filter((s) => s.time <= from - 0.01 || s.time > to);
  rest.push({ time: rest.some((s) => s.time < from) ? from : 0, offset, count: 1 });
  return rest.sort((a, b) => a.time - b.time);
}

// A small difference between segments means a slightly different tempo, so it is spread evenly.
export function offsetAt(segments, time) {
  let i = -1;
  while (segments[i + 1] && segments[i + 1].time <= time) i++;
  if (i < 0) return segments[0]?.offset || 0;
  const a = segments[i];
  const b = segments[i + 1];
  if (!b || Math.abs(b.offset - a.offset) >= 1.2) return a.offset;
  return a.offset + ((b.offset - a.offset) * (time - a.time)) / (b.time - a.time);
}

export const atTempo = (words, tempo) =>
  tempo === 1 ? words : words.map((w) => ({ word: w.word, time: w.time / tempo }));

// Tries tempos from 0.55 to 1.8 and keeps the one that matches most words. Returns null when
// another place in the lyrics fits almost as well.
export function findTempo(words, heard, hint) {
  if (heard.length < 8) return null;
  const middle = (heard[0].time + heard.at(-1).time) / 2;
  const place = (found) => (middle + found.offset) * found.tempo;
  const results = [];
  for (let tempo = 0.55; tempo < 1.82; tempo *= 1.015) {
    const found = findOffset(atTempo(words, tempo), heard, null);
    if (found) results.push({ ...found, tempo: +tempo.toFixed(4) });
  }
  if (hint) {
    const found = findOffset(atTempo(words, hint), heard, null);
    if (found) results.push({ ...found, score: found.score * 1.06, tempo: hint });
  }
  results.sort((a, b) => b.score - a.score);
  const best = results[0];
  // Measured on songs with someone else's lyrics: chance explains up to 7% of the words, a real match from 17%.
  if (!best || best.count < 11 || best.score < 3.5 || best.share < 0.11) return null;
  const rival = results.find((r) => Math.abs(place(r) - place(best)) > 3);
  return rival && best.score < rival.score * 1.2 ? null : best;
}

// Exact tempo from everything heard so far: the straight line closest to all matches.
export function refineTempo(words, heard, tempo, offset) {
  const times = groupBy(words.filter((w) => key(w.word).length > 1), (w) => key(w.word), (w) => w.time);
  let points = [];
  let currentTempo = tempo;
  let currentOffset = offset;
  for (const tolerance of [1.3, 1, 0.7, 0.6]) {
    points = [];
    for (const item of heard) {
      const places = times.get(key(item.word));
      if (!places) continue;
      const expected = (item.time + currentOffset) * currentTempo;
      const nearest = places.reduce((a, b) => (Math.abs(b - expected) < Math.abs(a - expected) ? b : a));
      if (Math.abs(nearest - expected) < tolerance) points.push([item.time, nearest]);
    }
    if (points.length < 12) return null;

    const meanX = points.reduce((sum, p) => sum + p[0], 0) / points.length;
    const meanY = points.reduce((sum, p) => sum + p[1], 0) / points.length;
    let covariance = 0;
    let variance = 0;
    for (const [x, y] of points) {
      covariance += (x - meanX) * (y - meanY);
      variance += (x - meanX) ** 2;
    }
    const slope = covariance / variance;
    if (!(Math.abs(slope / tempo - 1) < 0.05)) return null;
    currentTempo = slope;
    currentOffset = meanY / slope - meanX;
  }
  const x = points.map((p) => p[0]);
  return {
    tempo: +currentTempo.toFixed(5),
    offset: +currentOffset.toFixed(3),
    count: points.length,
    span: Math.max(...x) - Math.min(...x),
  };
}

// A tempo that comes from the length of the song is exact to tenths of a percent ("known"),
// so it is only replaced for a very good reason.
export const isOtherTempo = (candidate, found, tempo, known) =>
  !!candidate &&
  Math.abs(candidate.tempo / tempo - 1) > (known ? 0.03 : 0.012) &&
  (!found || candidate.score > found.score * (known ? 1.5 : 1.2));

export const isBetterTempo = (refined, tempo, known) =>
  !!refined &&
  refined.count > (known ? 40 : 24) &&
  refined.span > (known ? 70 : 35) &&
  Math.abs(refined.tempo / tempo - 1) < (known ? 0.012 : 0.04);
