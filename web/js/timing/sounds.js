// Compares lyrics with recognised speech by sound instead of spelling. Similar consonants count as
// one (b = p, g = k), so it works in any language, even if a model for another one was listening.

const CYRILLIC = Object.fromEntries(
  (
    'а:a б:p в:f г:k ґ:k д:t е:e є:ie ё:io ж:S з:s и:i і:i ї:ii й:i к:k л:l м:m н:n о:o п:p р:r с:s т:t ' +
    'у:u ф:f х:k ц:ts ч:tS ш:S щ:St ъ: ы:i ь: э:e ю:iu я:ia ә:a ғ:k қ:k ң:n ө:o ұ:u ү:u һ:k ј:i љ:l њ:n ' +
    'ћ:tS ђ:tS џ:tS ў:u'
  )
    .split(' ')
    .map((pair) => pair.split(':'))
);
const HAS_CYRILLIC = /[а-яґєіїёәғқңөұүһјљњћђџў]/;

const LATIN_RULES = [
  [/tsch|tch|sch|sh|zh|cz|sz|rz|[şșšśżžźčćç]/g, 'S'],
  [/ł/g, 'l'],
  [/ph/g, 'f'],
  null, // accents are removed here
  [/th/g, 't'],
  [/ck|qu|ch|gh|kh/g, 'k'],
  [/c(?=[eiy])/g, 's'],
  [/ee|ea|ie|y/g, 'i'],
  [/oo|ou/g, 'u'],
  [/[bp]+/g, 'p'],
  [/[dt]+/g, 't'],
  [/[gkqch]+/g, 'k'],
  [/[vwf]+/g, 'f'],
  [/[zs]+/g, 's'],
  [/x/g, 'ks'],
  [/j/g, 'i'],
  [/([lmnr])\1+/g, '$1'],
];

function latinSounds(word) {
  return LATIN_RULES.reduce(
    (text, rule) => (rule ? text.replace(...rule) : text.normalize('NFD').replace(/[^a-zS]/g, '')),
    word
  );
}

export function soundsOf(word) {
  const text = word.toLowerCase().normalize('NFC');
  return HAS_CYRILLIC.test(text) ? [...text].map((c) => CYRILLIC[c] ?? '').join('') : latinSounds(text);
}

// True for scripts that are neither Latin nor Cyrillic. Their reading comes from macOS.
export const needsReading = (word) =>
  /[^\u0000-\u052f\u1e00-\u20ff]/.test(word) && /\p{L}/u.test(word) && !HAS_CYRILLIC.test(word.toLowerCase());

const spread = (sounds, from, to) =>
  [...sounds].map((sound, i) => ({ sound, time: from + ((to - from) * (i + 0.5)) / sounds.length }));

// Notes for every sound which one follows it, because pairs say much more than single sounds.
function addPairs(list) {
  list.forEach((item, i) => {
    const next = list[i + 1];
    item.pair = next && next.time >= item.time && next.time - item.time < 0.5 ? item.sound + next.sound : '';
  });
  return list;
}

// Lyrics as sounds, grouped by sound and sorted by time. Rare sounds weigh more.
export function indexLyrics(lines, readings, tempo = 1) {
  const all = [];
  for (const line of lines) {
    line.raw.forEach((word, i) => {
      const from = line.times[i];
      const to = Math.min(line.times[i + 1] ?? Math.min(line.end, from + 0.45), from + 0.9);
      all.push(...spread(soundsOf(readings?.[word] || word), from / tempo, to / tempo));
    });
  }
  all.sort((a, b) => a.time - b.time);
  addPairs(all);

  const bySound = {};
  const share = {};
  for (const item of all) {
    (bySound[item.sound] ??= []).push(item);
    share[item.sound] = (share[item.sound] || 0) + 1 / all.length;
    if (item.pair) share[item.pair] = (share[item.pair] || 0) + 1 / all.length;
  }
  const weight = {};
  for (const key in share) {
    const vowel = key.length === 1 && 'aeiou'.includes(key);
    weight[key] = -Math.log(share[key]) * (vowel ? 0.5 : 1);
  }
  return { bySound, weight };
}

export const heardSounds = (takes) =>
  takes.flatMap((words) =>
    addPairs(
      words.flatMap((word) =>
        spread(soundsOf(word.reading || word.word), word.from, Math.min(word.to, word.from + 1.2))
      )
    )
  );

// For every offset between "from" and "to": how well the heard sounds fit the lyrics.
function matchCurve(lyrics, heard, from, to, step) {
  const tolerance = 0.4;
  const count = Math.ceil((to - from) / step) + 1;
  const total = new Float32Array(count);
  const best = new Float32Array(count);

  for (const item of heard) {
    const candidates = lyrics.bySound[item.sound];
    if (!candidates) continue;
    const first = item.time + from - tolerance;
    const last = item.time + to + tolerance;
    let low = 0;
    let high = candidates.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (candidates[middle].time < first) low = middle + 1;
      else high = middle;
    }

    const weight = lyrics.weight[item.sound];
    const pairWeight = (item.pair && lyrics.weight[item.pair]) || 0;
    const touched = [];
    for (let i = low; i < candidates.length && candidates[i].time <= last; i++) {
      const offset = candidates[i].time - item.time;
      const value = weight + (pairWeight && item.pair === candidates[i].pair ? pairWeight : 0);
      const start = Math.max(0, Math.ceil((offset - tolerance - from) / step));
      const end = Math.min(count - 1, Math.floor((offset + tolerance - from) / step));
      for (let k = start; k <= end; k++) {
        const score = (1 - Math.abs(from + k * step - offset) / tolerance) * value;
        if (score > best[k]) {
          if (!best[k]) touched.push(k);
          best[k] = score;
        }
      }
    }
    // Each heard sound counts once per offset, with its best match.
    for (const k of touched) {
      total[k] += best[k];
      best[k] = 0;
    }
  }
  return total;
}

// What a match looks like by accident, measured over the whole song.
export function noiseLevel(lyrics, heard, duration) {
  const curve = matchCurve(lyrics, heard, -8, Math.max(30, duration - 15), 0.35);
  const mean = curve.reduce((sum, v) => sum + v / curve.length, 0);
  const variance = curve.reduce((sum, v) => sum + (v - mean) ** 2 / curve.length, 0);
  return { mean, variance };
}

const CURVE_STEP = 0.05;

export function compareSounds(lyrics, heard, from, to, duration, noise = noiseLevel(lyrics, heard, duration)) {
  const curve = matchCurve(lyrics, heard, from, to, CURVE_STEP);
  return { from, step: CURVE_STEP, curve: Array.from(curve, (v) => +v.toFixed(1)), ...noise, count: heard.length };
}

// Joins the curves of several excerpts and finds the best offset.
//   score   how far it stands above the noise       lead    how far above the second best place
//   near    offsets we expect. Repeated lines give false peaks, so far places must convince more.
export function bestOffset(curves, near, distrust = 0.5) {
  const used = curves.filter((c) => c.count);
  if (!used.length) return null;
  const { from, step } = used[0];
  const expected = near == null ? null : [].concat(near);
  const penalty = (offset) =>
    expected ? distrust * Math.min(...expected.map((e) => Math.abs(offset - e))) : 0;
  const mean = used.reduce((sum, c) => sum + c.mean, 0);
  const deviation = Math.sqrt(used.reduce((sum, c) => sum + c.variance, 0)) || 1;

  const scores = used[0].curve.map((_, i) => {
    const value = used.reduce((sum, c) => sum + c.curve[i], 0);
    return (value - mean) / deviation - penalty(from + i * step);
  });
  let best = 0;
  scores.forEach((score, i) => {
    if (score > scores[best]) best = i;
  });
  let second = -9;
  scores.forEach((score, i) => {
    if (Math.abs(i - best) > 20 && score > second) second = score;
  });
  const offset = from + best * step;
  return {
    offset: +offset.toFixed(2),
    score: scores[best] + penalty(offset),
    lead: scores[best] - second,
    atEdge: best < 2 || best > scores.length - 3,
  };
}
