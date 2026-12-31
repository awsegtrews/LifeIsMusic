// Turns timed lyric lines into scenes: which font, size, place and trick every word gets,
// and how the camera travels from one line to the next. Nothing here is random between runs.
import { clamp, lerp, pick, seededRandom } from '../util.js';
import { FACES, PLAIN_FACE, largestHole, measureWord } from './fonts.js';
import { ACCENTS, CREAM } from './palette.js';
import { IDLE_EFFECTS, effectFor } from './meanings.js';

// Keeps the look of each style stable: the number goes into the random seed.
const STYLE_SEED = { dust: 9, water: 10, graphite: 11 };

// Area the words of one scene should fill.
const VIEW_WIDTH = 690;
const VIEW_HEIGHT = 478;

const longestIndex = (texts) => texts.reduce((best, text, i) => (text.length > texts[best].length ? i : best), 0);

// Picks a key from [[key, weight], …], avoiding the previous one when there is a choice.
function pickWeighted(random, options, previous) {
  const fresh = options.filter(([key, weight]) => weight > 0 && key !== previous);
  const pool = fresh.length ? fresh : options;
  let left = random() * pool.reduce((sum, option) => sum + option[1], 0);
  return (pool.find((option) => (left -= option[1]) <= 0) || pool[0])[0];
}

// ---- lines

function splitLongLine(line) {
  const count = line.words.length;
  let cut = Math.ceil(count / 2);
  let bestScore = Infinity;
  // Near the middle, preferably right after a punctuation mark.
  for (let j = 2; j < count - 1; j++) {
    const score = Math.abs(j - count / 2) - (/[,.;:?!]$/.test(line.raw[j - 1]) ? 2.2 : 0);
    if (score < bestScore) {
      bestScore = score;
      cut = j;
    }
  }
  return [
    { words: line.words.slice(0, cut), times: line.times.slice(0, cut), end: line.times[cut], line },
    { words: line.words.slice(cut), times: line.times.slice(cut), end: line.end, line },
  ];
}

// Lines short enough for one scene. Long instrumental parts show the title, artist and album.
function toChunks(lines, song) {
  const chunks = [];
  const album = song.album.includes(song.artist) ? [song.title, '', song.album] : [song.title, song.artist, song.album];
  const credits = [song.title, album.filter(Boolean).join(' '), song.artist || song.title];
  let shown = 0;

  const addPause = (from, to) => {
    const count = Math.max(1, Math.round((to - from) / 8));
    for (let i = 0; i < count; i++) {
      const start = lerp(from, to, i / count);
      const words = credits[shown % 3].split(/\s+/).filter(Boolean).slice(0, 14);
      const step = Math.min(0.46, ((to - from) / count - 1.2) / words.length);
      chunks.push({
        words,
        times: words.map((_, j) => start + 0.35 + j * step),
        end: lerp(from, to, (i + 1) / count),
        pause: true,
        ring: shown % 3 === 1,
      });
      shown++;
    }
  };

  let sungUntil = 0;
  for (const line of lines) {
    if (!line.words.length) continue;
    if (line.start - sungUntil > 5) addPause(sungUntil, line.start - 0.8);
    const limit = line.end - line.start > 2.6 ? 7 : 10;
    if (line.words.length > limit) chunks.push(...splitLongLine(line));
    else chunks.push({ words: line.words, times: line.times, end: line.end, line });
    const last = line.times.at(-1);
    sungUntil = last + Math.min(2.2, line.end - last);
  }
  if (song.duration - sungUntil > 5 || !chunks.length) {
    addPause(sungUntil, Math.max(song.duration, sungUntil + 6));
  }
  return chunks;
}

// ---- words

const DESCENDERS = /[gjpqyQJруфцщдхДЦЩ,]/;
const LOW_LETTERS = /[gjpqyруфцщд]/;

// On water nothing may hang below the surface.
const unfitForWater = (face, word) =>
  face.outline ||
  (!face.caps && DESCENDERS.test(word)) ||
  (word.length < 3 && face.caps && !LOW_LETTERS.test(word));

function dressWords(random, texts, times, style) {
  const hero = longestIndex(texts);
  const entrances = style === 'graphite' ? ['drift', 'drop', 'slide', 'zoom'] : ['drift', 'drift', 'drop', 'slide'];
  let lastFace = -1;
  let lastColor = '';

  return texts.map((text, index) => {
    let faceIndex, face;
    do {
      faceIndex = Math.floor(random() * FACES.length);
      face = FACES[faceIndex];
    } while (
      faceIndex === lastFace ||
      (style === 'water' && unfitForWater(face, text)) ||
      (text.length > 9 && face.width > 120)
    );
    lastFace = faceIndex;

    let color = index === hero || random() < 0.42 ? pick(random, ACCENTS) : CREAM;
    while (color === lastColor && color !== CREAM) color = pick(random, ACCENTS);
    if (color === CREAM && lastColor === CREAM && random() < 0.5) color = pick(random, ACCENTS);
    lastColor = color;

    return {
      text: face.caps ? text.toUpperCase() : text,
      face,
      color,
      outline: face.outline,
      size: 100 * face.level,
      time: times[index],
      entrance: pick(random, entrances),
      index,
    };
  });
}

// Chooses what a word does while it stays and how it arrives, given the time until the next one.
function addTricks(random, chunk, style, history) {
  const words = dressWords(random, chunk.words, chunk.times, style);
  const hero = longestIndex(words.map((word) => word.text));

  words.forEach((word, i) => {
    const room = (words[i + 1]?.time ?? chunk.end) - word.time;
    const length = word.text.length;

    const meaning = effectFor(chunk.words[i]);
    if (meaning) word.effect = meaning;
    else if ((i === hero && room > 0.3) || room > 0.75) {
      word.effect = pickWeighted(random, IDLE_EFFECTS.map((effect) => [effect, 1]), history.effect);
    } else word.effect = '';
    if (word.outline && ['ripple', 'crack', 'echo', 'paint'].includes(word.effect)) word.effect = 'beat';
    if (length < 3 && ['spread', 'squeeze', 'paint'].includes(word.effect)) {
      word.effect = word.effect === 'spread' ? 'big' : 'beat';
    }
    if (word.effect) history.effect = word.effect;

    const hurried = room < 0.24;
    const short = room < 0.75;
    const graphite = style === 'graphite';
    if (word.effect === 'type' && !hurried) word.entrance = 'type';
    else if (word.effect === 'fall') word.entrance = 'drop';
    else {
      word.entrance = pickWeighted(
        random,
        [
          ['drift', 1.4],
          ['drop', 1],
          ['slide', 1],
          ['grow', 1.4],
          ['focus', 1.8],
          ['zoom', graphite && !hurried ? 1 : 0.3],
          ['shuffle', short || length < 3 ? 0 : graphite ? 1.6 : 1],
          ['gather', short || length < 3 ? 0 : style === 'dust' ? 1.7 : 0.9],
          ['type', short || length < 4 ? 0 : 0.8],
        ],
        history.entrance
      );
    }
    history.entrance = word.entrance;
  });
  return words;
}

// ---- boxes

function boundingBox(words) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const word of words) {
    left = Math.min(left, word.x);
    top = Math.min(top, word.y - word.ascent);
    right = Math.max(right, word.x + word.width);
    bottom = Math.max(bottom, word.y + word.descent);
  }
  return [left, top, right, bottom];
}

// The same box with the space that moving words need.
function roomyBox(words) {
  let [left, top, right, bottom] = boundingBox(words);
  for (const word of words) {
    let extra = 0;
    if (word.effect === 'spread') extra = (word.letters.length - 1) * word.size * 0.0425 + 8;
    else if (word.effect === 'big') extra = word.width * 0.05;
    else if (word.effect === 'circle') extra = word.size * 0.24;
    left = Math.min(left, word.x - extra);
    right = Math.max(right, word.x + word.width + extra);
    if (word.effect === 'circle' || word.effect === 'float') {
      top = Math.min(top, word.y - word.ascent - word.size * 0.2);
    }
    if (word.effect === 'circle') bottom = Math.max(bottom, word.y + word.descent + word.size * 0.1);
  }
  return [left, top, right, bottom];
}

const lookAt = ([left, top, right, bottom], maxZoom = 1.45) => ({
  x: (left + right) / 2,
  y: (top + bottom) / 2,
  zoom: Math.min(VIEW_WIDTH / (right - left), VIEW_HEIGHT / (bottom - top), maxZoom),
});

function rescale(word, factor) {
  word.size *= factor;
  return measureWord(word);
}

// Puts words side by side from x = 0 and returns the total width.
function setInRow(words) {
  let x = 0;
  words.forEach((word, i) => {
    measureWord(word);
    if (i) x += (0.24 * (words[i - 1].size + word.size)) / 2;
    word.x = x;
    x += word.width;
  });
  return x;
}

// ---- the ways a line can be set

// All words on a wheel that turns with the singing.
function layoutRing(scene) {
  const radius = 226;
  const gap = 26;
  const circumference = 2 * Math.PI * radius;
  const place = (factor) => {
    let offset = 0;
    for (const word of scene.words) {
      rescale(word, factor);
      word.offset = offset;
      offset += word.width + gap * factor;
    }
    return offset;
  };

  for (const word of scene.words) {
    if (word.face.outline) {
      word.face = PLAIN_FACE;
      word.outline = undefined;
    }
  }
  const total = place(0.92);
  if (total > circumference * 0.9) place((circumference * 0.9) / total);
  for (const word of scene.words) {
    word.x = -word.width / 2;
    word.y = -radius;
  }
  scene.radius = radius;
  scene.targets = [{ time: scene.start, x: 0, y: -6, zoom: 0.98 }];
}

// One long row, the camera runs along with the voice.
function layoutRun(scene) {
  const { words } = scene;
  let x = 0;
  words.forEach((word, i) => {
    rescale(word, 1.4 + (0.35 * i) / words.length);
    if (word.width > 520) rescale(word, 520 / word.width);
    word.x = x;
    word.y = 50;
    x += word.width + word.size * 0.27;
  });
  scene.targets = words.map((word) => ({
    time: word.time,
    x: word.x + word.width / 2 - 20,
    y: 8,
    zoom: 1,
    lead: 0.62,
    duration: 0.95,
  }));
}

// Every word is bigger than the one before, the camera backs away.
function layoutGrow(scene) {
  const { words } = scene;
  let x = 0;
  words.forEach((word, i) => {
    rescale(word, 1.1 * Math.pow(1.26, i));
    word.x = x;
    word.y = 0;
    x += word.width + word.size * 0.16;
  });
  scene.targets = words.map((word, i) => ({
    time: word.time,
    ...lookAt(roomyBox(words.slice(0, i + 1)), 1.3),
    lead: 0.78,
    duration: 1,
  }));
}

function layoutStairs(scene) {
  const { words } = scene;
  words.forEach(measureWord);
  let x = 0;
  let y = 0;
  words.forEach((word, i) => {
    rescale(word, Math.min(1.25, 330 / word.width));
    if (i) {
      const above = words[i - 1];
      y += word.ascent + 26 + above.descent * 0.8;
      x += above.width * 0.46 + 10;
    }
    word.x = x;
    word.y = y;
  });
  holdCamera(scene, roomyBox(words), 1.3);
}

// A row bent upwards or downwards.
function layoutArc(scene, random) {
  const { words } = scene;
  const factor = 660 / setInRow(words);
  for (const word of words) word.size *= factor;
  const width = setInRow(words);
  for (const word of words) {
    word.x -= width / 2;
    word.y = 0;
  }
  const radius = 430;
  const rise = radius * (1 - Math.cos(width / 2 / radius));
  const up = random() < 0.7;
  scene.arc = up ? radius : -radius;
  const ascent = Math.max(...words.map((word) => word.ascent));
  const descent = Math.max(...words.map((word) => word.descent));
  const box = up
    ? [-width / 2, -ascent, width / 2, rise + descent]
    : [-width / 2, -rise - ascent, width / 2, descent];
  holdCamera(scene, box, 1.15);
}

// Splits words into rows with a similar number of letters.
function balanceRows(words, rowCount) {
  const rows = [];
  let next = 0;
  let lettersLeft = words.reduce((sum, word) => sum + word.text.length, 0);
  for (let k = 0; k < rowCount; k++) {
    const target = lettersLeft / (rowCount - k);
    const row = [];
    let letters = 0;
    const improves = () =>
      Math.abs(letters + words[next].text.length - target) <= Math.abs(letters - target);
    while (next < words.length && (!row.length || (words.length - next > rowCount - k - 1 && improves()))) {
      row.push(words[next]);
      letters += words[next].text.length;
      next++;
    }
    if (k === rowCount - 1) while (next < words.length) row.push(words[next++]);
    lettersLeft -= letters;
    if (row.length) rows.push(row);
  }
  return rows;
}

// Rows stretched to about the same width, like a poster.
function layoutStack(scene, random) {
  const { words } = scene;
  const letters = words.reduce((sum, word) => sum + word.text.length, 0);
  const rowCount = clamp(Math.round(Math.sqrt(0.36 * letters)), 1, Math.min(words.length, 5));
  const rows = balanceRows(words, rowCount);
  const align = pick(random, [0, 0, 0, 0.5, 1]);
  let y = 0;
  for (const row of rows) {
    const natural = setInRow(row);
    const tallest = Math.max(...row.map((word) => word.ascent));
    const factor = Math.min((VIEW_WIDTH * (0.8 + 0.2 * random())) / natural, 215 / tallest);
    for (const word of row) word.size *= factor;
    const width = setInRow(row);
    y += Math.max(...row.map((word) => word.ascent));
    for (const word of row) {
      word.x += (VIEW_WIDTH - width) * align;
      word.y = y;
    }
    y += Math.max(...row.map((word) => word.descent)) * 0.8 + 32;
  }
  holdCamera(scene, roomyBox(words), 1.3);
}

// An almost still camera: one slow push in over the whole scene.
function holdCamera(scene, box, maxZoom) {
  const view = lookAt(box, maxZoom);
  const lastWord = scene.words.at(-1).time;
  scene.targets = [
    {
      time: scene.start - 2,
      x: view.x - 10 / view.zoom,
      y: view.y - (box[3] - box[1]) * 0.035,
      zoom: view.zoom * 1.045,
    },
    { time: scene.start, ...view, lead: 0.3, duration: Math.max(2.2, lastWord - scene.start + 1.6) },
  ];
}

// A long last note: the word gets wider for as long as it sounds.
function stretchLastWord(scene, held) {
  const word = scene.words.at(-1);
  const target = word.width;
  word.face = { weight: 840, width: 100, spacing: -0.02 };
  word.outline = undefined;
  word.stretch = { from: 30, to: 100, fromWeight: 200, toWeight: 880 };
  word.size = Math.min(word.size, scene.kind === 'grow' ? word.size : 230);

  let low = 34;
  let high = 150;
  for (let i = 0; i < 7; i++) {
    const middle = (low + high) / 2;
    word.stretch.to = middle;
    measureWord(word);
    if (word.width > target) high = middle;
    else low = middle;
  }
  word.stretch.to = low;
  measureWord(word);
  if (word.width > target * 1.02) rescale(word, target / word.width);
  word.entrance = 'none';
  word.effect = '';
  word.stretchTime = Math.min(held * 0.7, 2.8);
}

function layoutScene(chunk, index, previous, style, history) {
  const random = seededRandom(index * 31 + STYLE_SEED[style] * 1009);
  const count = chunk.words.length;
  const letters = chunk.words.join('').length;
  const duration = chunk.end - chunk.times[0];
  const pace = count > 1 ? (chunk.times.at(-1) - chunk.times[0]) / (count - 1) : 9;
  const graphite = style === 'graphite';

  const scene = {
    start: chunk.times[0],
    end: chunk.end,
    line: chunk.line,
    pause: chunk.pause,
    words: addTricks(random, chunk, style, history),
  };
  const last = scene.words.at(-1);
  const held = chunk.end - last.time;

  scene.kind = chunk.ring
    ? 'ring'
    : pickWeighted(
        random,
        [
          ['stack', count < 2 ? 5 : 2.6],
          ['run', count >= 3 && pace >= 0.34 ? 1.3 : 0],
          ['ring', letters >= 12 && letters <= 40 && count >= 3 && duration > 1.6 ? (graphite ? 0.9 : 1.5) : 0],
          ['grow', count >= 2 && count <= 4 && letters <= 14 && pace >= 0.3 ? 1.6 : 0],
          ['stairs', count >= 3 && count <= 5 && letters <= 26 ? 1.5 : 0],
          ['arc', count >= 2 && count <= 5 && letters >= 7 && letters <= 16 ? 2 : 0],
        ],
        previous?.kind === 'stack' ? '' : previous?.kind
      );

  if (scene.kind === 'ring') {
    layoutRing(scene);
    return scene;
  }
  if (scene.kind === 'run') layoutRun(scene);
  else if (scene.kind === 'grow') layoutGrow(scene);
  else if (scene.kind === 'stairs') layoutStairs(scene);
  else if (scene.kind === 'arc') layoutArc(scene, random);
  else layoutStack(scene, random);

  if (
    !['run', 'arc'].includes(scene.kind) &&
    held > 1.3 &&
    last.text.length < 11 &&
    (graphite || random() < 0.35) &&
    !['ripple', 'crack', 'type'].includes(last.effect)
  ) {
    stretchLastWord(scene, held);
  }
  return scene;
}

// ---- from one scene to the next

// A placement says where a scene stands in the coordinates of the scene before it.
export function toLocal(placement, x, y) {
  const dx = x - placement.x;
  const dy = y - placement.y;
  const cos = Math.cos(placement.angle);
  const sin = Math.sin(placement.angle);
  return [(dx * cos + dy * sin) / placement.scale, (-dx * sin + dy * cos) / placement.scale];
}

export function toParent(placement, x, y) {
  const cos = Math.cos(placement.angle);
  const sin = Math.sin(placement.angle);
  return [
    placement.x + placement.scale * (x * cos - y * sin),
    placement.y + placement.scale * (x * sin + y * cos),
  ];
}

const STEADY_EFFECTS = ['far', 'small', 'spread', 'float', 'fall', 'big', 'ripple', 'crack', 'squeeze'];

// Letters of the old line fly over and become letters of the new one. Returns how many do.
function morphLetters(scene, previous) {
  scene.borrowed = [];
  if (previous.kind === 'ring' || scene.kind === 'ring' || previous.arc || scene.arc) return 0;

  const sources = [];
  for (const word of previous.words) {
    if (word.stretch || word.outline || STEADY_EFFECTS.includes(word.effect)) continue;
    word.letters.forEach((letter, i) =>
      sources.push({
        key: letter.toLowerCase(),
        word,
        index: i,
        x: word.x + (word.edges[i] + word.edges[i + 1]) / 2,
        y: word.y,
      })
    );
  }

  const leave = scene.start - scene.lead;
  for (const word of scene.words) {
    if (word.time > scene.start + 0.75 || word.stretch || word.outline || word.entrance === 'type') continue;
    word.letters.forEach((letter, i) => {
      const matches = sources.filter((source) => !source.taken && source.key === letter.toLowerCase());
      if (!matches.length) return;
      const targetX = word.x + word.edges[i];
      const distance = (source) => Math.abs(toLocal(scene.placement, source.x, source.y)[0] - targetX);
      const source = matches.reduce((best, item) => (distance(item) < distance(best) ? item : best));
      source.taken = true;

      const [x, y] = toLocal(scene.placement, source.x, source.y);
      const start = Math.max(leave, word.time - 0.66);
      word.morphs ??= {};
      word.morphs[i] = {
        x,
        y,
        letter: source.word.letters[source.index],
        word: source.word,
        letterWidth: source.word.edges[source.index + 1] - source.word.edges[source.index],
        scale: 1 / scene.placement.scale,
        start,
        duration: Math.max(0.42, word.time + 0.05 - start),
      };
      scene.borrowed.push([source.word, source.index]);
    });
  }
  return scene.borrowed.length;
}

function linkScenes(scene, previous, index, style, history) {
  const random = seededRandom(index * 77 + STYLE_SEED[style] * 13 + 5);
  const from = previous.targets.at(-1);
  const to = scene.targets[0];
  const gap = scene.start - previous.words.at(-1).time;
  const side = random() < 0.5 ? -1 : 1;

  // The new scene starts where the camera looks now, moved by some screen pixels.
  const place = (dx, dy, angle = 0, zoom = 1, x = from.x, y = from.y) => {
    const scale = to.zoom / (from.zoom * zoom);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: x + dx / from.zoom - scale * (to.x * cos - to.y * sin),
      y: y + dy / from.zoom - scale * (to.x * sin + to.y * cos),
      scale,
      angle,
    };
  };

  const canDive =
    gap > 0.8 && previous.kind !== 'ring' && !previous.arc && !previous.words.some((word) => word.stretch);
  const hole = canDive
    ? largestHole(previous.words.reduce((best, word) => (word.size > best.size ? word : best)))
    : null;

  scene.via =
    gap < 0.62
      ? 'swap'
      : pickWeighted(
          random,
          [
            ['swap', 3],
            ['down', 1.3],
            ['side', 1.2],
            ['tilt', 0.9],
            ['turn', style === 'graphite' && gap > 0.95 ? 1.6 : 0],
            ['dive', hole && hole.radius > 6 ? (style === 'dust' ? 2.4 : 1) : 0],
            ['out', gap > 0.8 ? 1.2 : 0],
          ],
          previous.via === 'swap' ? '' : previous.via
        );

  const swap = scene.via === 'swap';
  scene.lead = swap ? clamp(gap * 0.68, 0.14, 0.58) : Math.min(1.25, gap * 0.85);
  scene.settle = swap ? 0.42 : 0.34;
  scene.exitTime = scene.lead + (swap ? 0.1 : 0.3);

  // Short transitions travel less, otherwise the jump is too harsh.
  const reach = (distance) => Math.min(distance, 820 * (scene.lead + scene.settle));
  const placements = {
    swap: () => place(0, 0),
    down: () => place(0, reach(600)),
    side: () => place(side * reach(860), 0),
    tilt: () => place(reach(760), side * 140, side * 0.2),
    turn: () => place(reach(620), side * reach(300), (side * Math.PI) / 2),
    out: () => place(0, 0, 0, 0.14),
    dive: () => place(0, 0, side * 0.1, 900 / (hole.radius * from.zoom), hole.x, hole.y),
  };
  scene.placement = placements[scene.via]();

  // How the old line leaves.
  const morphed = swap ? morphLetters(scene, previous) : 0;
  if (['dive', 'out'].includes(scene.via)) scene.exit = '';
  else if (!swap) {
    scene.exit = pickWeighted(random, [['fade', 1.4], ['dust', 1], ['fold', 1]], history.exit);
  } else if (morphed >= 4) scene.exit = 'morph';
  else {
    scene.exit = pickWeighted(
      random,
      [['fall', 1], ['lift', 1], ['dust', 1.3], ['fold', 1], ['suck', 1], ['through', 1.6]],
      history.exit
    );
  }
  if (scene.exit === 'morph') {
    for (const [word, letter] of scene.borrowed) (word.lent ??= {})[letter] = true;
  } else {
    for (const word of scene.words) delete word.morphs;
  }
  if (scene.exit) history.exit = scene.exit;
}

// ---- whole song

export function buildScenes(lines, song, style) {
  const history = { effect: '', entrance: '', exit: '' };
  const scenes = [];
  toChunks(lines, song).forEach((chunk, index) => {
    const previous = scenes[index - 1];
    const scene = layoutScene(chunk, index, previous, style, history);
    for (const word of scene.words) {
      word.scene = index;
      word.line = chunk.line;
      word.centerX = word.x + word.width / 2;
      word.centerY = word.y - word.ascent * 0.45;
    }
    if (previous) linkScenes(scene, previous, index, style, history);
    else {
      scene.lead = 0.3;
      scene.settle = 0.05;
    }
    scenes.push(scene);
  });
  return scenes;
}

// The water style has no scenes: all words stand in one endless row on the surface.
export function buildShore(lines, song) {
  const words = [];
  const chunks = toChunks(lines, song);
  let x = 0;
  chunks.forEach((chunk, index) => {
    x += 200;
    const random = seededRandom(index * 31 + 10090);
    for (const word of dressWords(random, chunk.words, chunk.times, 'water')) {
      rescale(word, 2.1);
      const fit = Math.min(1, 500 / word.width, 250 / word.ascent);
      if (fit < 1) rescale(word, fit);
      word.x = x;
      word.y = 0;
      x += word.width + word.size * 0.24;
      word.scene = index;
      word.sinkAt = chunks[index + 1] ? chunks[index + 1].times[0] : song.duration;
      word.line = chunk.line;
      words.push(word);
    }
  });
  return words;
}
