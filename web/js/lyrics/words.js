// Draws one word at one moment: how its letters arrive, what they do while they stay and how they go.
import { backOut, clamp, createCanvas, easeInOut, easeOut, lerp, smoothstep } from '../util.js';
import { project } from './camera.js';
import { letterEdges, ruler, useWordFont } from './fonts.js';
import { HEIGHT, WIDTH } from './geometry.js';
import { AMBER, BLUE, CORAL, CREAM, SAGE, mixColors } from './palette.js';

const DEGREES = 180 / Math.PI;
const PAINTS = [CREAM, AMBER, CORAL, BLUE, SAGE];
const ALPHABET = 'abcdefghijklmnoprstuvwxyz';

// Letters move as if on a spring, but never past the end.
const spring = (x) => (x >= 1 ? 1 : backOut(x));

// A stable random number for a letter of a word.
const noise = (word, letter, channel) => {
  const v = Math.sin(word.time * 91.7 + letter * 37.3 + channel * 17.9) * 43758.5453;
  return v - Math.floor(v);
};

export const wordMatrix = (scale, camera, x = 0, y = 0) => {
  const [originX, originY] = project(camera, x, y);
  return new DOMMatrix([scale, 0, 0, scale, 0, 0])
    .translate(originX, originY)
    .rotate(-camera.angle * DEGREES)
    .scale(camera.zoom, camera.zoom);
};

// Fonts for a word that gets wider while it is held.
const STRETCH_STEPS = 20;
function stretchFonts(word) {
  if (!word.stretchFonts) {
    const { from, to, fromWeight, toWeight } = word.stretch;
    word.stretchFonts = Array.from({ length: STRETCH_STEPS + 1 }, (_, i) => {
      const t = i / STRETCH_STEPS;
      const scale = useWordFont(word, lerp(from, to, t), Math.round(lerp(fromWeight, toWeight, t)));
      return { font: ruler.font, scale, edges: letterEdges(word, scale) };
    });
  }
  return word.stretchFonts;
}

// Changes of the whole word: size, angle, opacity and glow.
function wordPose(word, age, time, rhythm) {
  const settled = smoothstep((age - 0.5) / 0.55);
  const pose = { zoom: 1, angle: 0, alpha: 1, heat: Math.exp(-Math.max(0, age - 0.12) * 1.7), settled };

  switch (word.effect) {
    case 'beat':
      pose.zoom += 0.09 * rhythm.hit(time, 0) * settled;
      break;
    case 'heart': {
      const phase = ((((age - 0.5) % 0.95) + 0.95) % 0.95) / 0.95;
      const pulse = Math.exp(-(((phase - 0.12) / 0.07) ** 2)) + 0.6 * Math.exp(-(((phase - 0.34) / 0.08) ** 2));
      pose.zoom += 0.12 * settled * pulse;
      break;
    }
    case 'far': {
      const q = easeInOut(clamp((age - 0.45) / 2.2));
      pose.zoom -= 0.36 * q;
      pose.alpha -= 0.35 * q;
      break;
    }
    case 'big':
      pose.zoom += 0.09 * easeInOut(clamp((age - 0.25) / 1.1));
      break;
    case 'small':
      pose.zoom -= 0.36 * easeInOut(clamp((age - 0.3) / 0.9));
      break;
    case 'clock':
      pose.angle = 5 * Math.sin((age - 0.5) * 3.3) * settled;
      break;
    case 'fire':
      pose.heat = Math.max(pose.heat, (0.5 + 0.2 * Math.sin(time * 7) + 0.12 * Math.sin(time * 17)) * settled);
      break;
  }
  if (word.entrance === 'zoom') {
    const q = easeOut(clamp(age / 0.46));
    pose.zoom *= lerp(1.5, 1, q);
    pose.angle += lerp(-6, 0, q);
    pose.alpha *= clamp(age / 0.3);
  }
  return pose;
}

// What a letter does while the word stays. Changes the letter in place.
function applyEffect(letter, i, word, age, time, settled, rhythm) {
  const { size } = word;
  const fromMiddle = i - (word.letters.length - 1) / 2;

  switch (word.effect) {
    case 'sway':
      letter.angle = 7 * Math.sin(time * 2.3 + i * 0.55) * settled;
      letter.pivot = 0.7;
      break;
    case 'wave':
      letter.y -= size * 0.07 * Math.sin(time * 3.8 - i * 0.7) * settled;
      break;
    case 'equalizer':
      letter.scaleY = 1 + 0.5 * rhythm.hit(time, i * 1.7) * settled;
      letter.pivot = 0;
      break;
    case 'shake':
      letter.x += size * 0.014 * (Math.sin(time * 41 + i * 2.1) + Math.sin(time * 29 + i * 5)) * settled;
      letter.y += size * 0.012 * Math.sin(time * 37 + i * 3.7) * settled;
      break;
    case 'spread':
      letter.x += fromMiddle * size * 0.085 * easeInOut(clamp((age - 0.35) / 1.6));
      break;
    case 'squeeze':
      letter.x -= fromMiddle * letter.width * 0.15 * easeInOut(clamp((age - 0.4) / 0.7));
      break;
    case 'fall':
      if (age > 0.55) {
        const q = spring(clamp((age - 0.55 - i * 0.07) / 0.7));
        letter.y += size * 0.17 * q * (i % 2 ? 1 : 0.45);
        letter.angle += (noise(word, i, 2) - 0.5) * 26 * q;
      }
      break;
    case 'float': {
      const rise = 0.2 * easeInOut(clamp((age - 0.4 - i * 0.05) / 1.4)) * (0.55 + 0.45 * noise(word, i, 3));
      letter.y -= size * (rise + 0.02 * Math.sin(time * 2 + i) * settled);
      break;
    }
    case 'hop': {
      const fade = Math.exp(-Math.max(0, age - 0.5) * 0.55);
      letter.y -= size * 0.2 * Math.abs(Math.sin((age - 0.5) * 5.2 - i * 0.45)) * settled * fade;
      break;
    }
    case 'paint': {
      const q = (age - 0.5) * 1.7 - i * 0.2;
      if (age > 0.5 && q > 0) {
        const paints = [word.color, ...PAINTS.filter((color) => color !== word.color)];
        const step = Math.floor(q);
        letter.color = mixColors(paints[step % 5], paints[(step + 1) % 5], smoothstep((q - step) * 1.6));
      }
      break;
    }
  }
  if (!['equalizer', 'ripple', 'crack', 'shake'].includes(word.effect)) {
    letter.y -= size * 0.05 * rhythm.hit(time, i) * smoothstep((age - 0.6) / 0.4);
  }
}

const ARRIVAL_TIME = { shuffle: 0.56, gather: 0.54 };

// How a letter comes in. Returns false while it is not visible yet.
function applyEntrance(letter, i, word, age) {
  const { size, entrance } = word;
  const count = word.letters.length;

  if (entrance === 'type') {
    const pressed = i * Math.min(0.075, 0.4 / count);
    if (age < pressed) return false;
    letter.alpha = smoothstep((age - pressed) / 0.12);
    letter.scaleX = letter.scaleY = 1 + 0.08 * Math.exp(-(age - pressed) * 12);
    return true;
  }
  if (entrance === 'none') {
    letter.alpha = smoothstep(age / 0.3);
    return true;
  }
  if (entrance === 'zoom') return true;

  const progress = clamp((age - i * Math.min(0.045, 0.22 / count)) / (ARRIVAL_TIME[entrance] ?? 0.44));
  if (progress <= 0) return false;
  const arrived = spring(progress);
  const left = 1 - arrived;
  letter.alpha = smoothstep(progress * 1.8);

  switch (entrance) {
    case 'drift':
      letter.x += left * size * 0.24;
      letter.y -= left * size * 0.16;
      letter.angle += left * 14;
      letter.scaleY *= lerp(0.85, 1, arrived);
      letter.scaleX = letter.scaleY;
      break;
    case 'drop':
      letter.y -= left * size * 0.6;
      letter.angle += (i % 2 ? 1 : -1) * left * 14;
      break;
    case 'slide':
      letter.x += left * size * 0.8;
      letter.angle -= left * 9;
      break;
    case 'grow':
      letter.scaleY *= Math.max(0.02, arrived);
      letter.pivot = 0;
      break;
    case 'shuffle': {
      // Runs through a few wrong letters before the right one.
      const step = Math.round(progress * 4);
      if (step < 4) {
        const random = ALPHABET[Math.floor(noise(word, i, step + 5) * 25)];
        const capital = letter.text === letter.text.toUpperCase();
        letter.text = capital ? random.toUpperCase() : random;
      }
      break;
    }
    case 'gather': {
      const direction = noise(word, i, 6) * 6.28;
      letter.x += left * size * 1.3 * Math.cos(direction);
      letter.y += left * size * 0.95 * Math.sin(direction);
      letter.angle += left * 20 * (noise(word, i, 7) - 0.5);
      break;
    }
    case 'focus': {
      const blur = 1 - smoothstep((progress - 0.2) / 0.7);
      letter.scaleY *= 1 + 0.22 * left;
      letter.scaleX = letter.scaleY;
      letter.alpha = smoothstep(progress / 0.75);
      if (blur > 0.02) letter.haze = blur * smoothstep(progress * 3) * 0.8;
      break;
    }
  }
  return true;
}

// How a letter leaves. "exit" is { kind, progress, toward, center }.
function applyExit(letter, i, word, exit) {
  const { size } = word;
  const progress = clamp(exit.progress * 1.45 - (i / word.letters.length) * 0.45);
  const q = progress * progress;
  const a = noise(word, i, 8);
  const b = noise(word, i, 9);

  switch (exit.kind) {
    case 'fall':
      letter.y += q * size * 2 * (0.7 + 0.6 * a);
      letter.angle += (b - 0.5) * 24 * q;
      letter.alpha *= 1 - smoothstep(progress);
      break;
    case 'lift':
      letter.y -= q * size * 1.5 * (0.6 + 0.8 * a);
      letter.angle += (b - 0.5) * 20 * q;
      letter.alpha *= 1 - smoothstep(progress);
      break;
    case 'dust':
      letter.x += q * size * (0.8 + 1.8 * a);
      letter.y -= progress * size * 0.45 * (b - 0.25);
      letter.scaleX *= 1 - 0.5 * progress;
      letter.scaleY *= 1 - 0.5 * progress;
      letter.angle += (a - 0.5) * 20 * q;
      letter.alpha *= 1 - smoothstep(progress);
      break;
    case 'fold':
      letter.scaleY *= Math.max(0.02, 1 - smoothstep(progress));
      letter.pivot = 0;
      letter.alpha *= 1 - progress * progress * progress;
      break;
    case 'suck':
      letter.x = lerp(letter.x, exit.toward[0], q);
      letter.y = lerp(letter.y, exit.toward[1], q);
      letter.scaleX *= 1 - 0.8 * q;
      letter.scaleY *= 1 - 0.8 * q;
      letter.alpha *= 1 - smoothstep(progress);
      break;
    default:
      letter.alpha *= 1 - smoothstep(exit.progress * 1.25);
  }
}

// A letter borrowed from the previous line on its way to its new place.
function drawMorph(ink, ctx, word, i, base, font, fontScale, letterWidth, time, alpha) {
  const morph = word.morphs[i];
  const progress = smoothstep((time - morph.start) / morph.duration);
  if (progress >= 1) return false;

  const { size } = word;
  const old = morph.word;
  const targetX = word.x + word.edges[i] + letterWidth / 2;
  const currentSize = lerp(old.size * morph.scale, size, progress);
  const lift = Math.sin(Math.PI * progress);
  const matrix = base
    .translate(lerp(morph.x, targetX, progress), lerp(morph.y, word.y, progress) - lift * size * 0.28 - currentSize * 0.3)
    .rotate(lift * (noise(word, i, 1) - 0.5) * 16);
  const newShare = smoothstep((progress - 0.25) / 0.5);

  if (newShare < 0.99) {
    const glyph = matrix
      .scale(currentSize / old.size)
      .translate(-morph.letterWidth / 2, old.size * 0.3)
      .scale(old.fontScale);
    ink.letters(ctx, old, [[morph.letter, glyph, 1 - newShare]], { alpha });
  }
  if (newShare > 0.01) {
    const glyph = matrix.scale(currentSize / size).translate(-letterWidth / 2, size * 0.3).scale(fontScale);
    ink.letters(ctx, word, [[word.letters[i], glyph, newShare]], { alpha, heat: 0.3, font });
  }
  return true;
}

// Ripples and cracks move slices of a ready picture of the word.
export class SpriteCache {
  constructor() {
    this.sprites = new Map();
  }

  clear() {
    this.sprites.clear();
  }

  get(word, zoom, scale) {
    const cached = this.sprites.get(word);
    if (cached?.scale === scale) return cached;
    const pad = word.size * 0.3;
    const density = scale * Math.min(zoom, 1.5);
    const canvas = createCanvas(
      Math.ceil((word.width + 2 * pad) * density),
      Math.ceil((word.ascent + word.descent + 2 * pad) * density)
    );
    const ctx = canvas.getContext('2d');
    ctx.font = word.font;
    ctx.fillStyle = word.color;
    ctx.letterSpacing = '0px';
    word.letters.forEach((letter, i) => {
      const s = density * word.fontScale;
      ctx.setTransform(s, 0, 0, s, (pad + word.edges[i]) * density, (pad + word.ascent) * density);
      ctx.fillText(letter, 0, 0);
    });
    const sprite = { canvas, pad, density, scale };
    this.sprites.set(word, sprite);
    if (this.sprites.size > 8) this.sprites.delete(this.sprites.keys().next().value);
    return sprite;
  }
}

function drawSprite(ctx, word, sprite, matrix, age, time, zoom, alpha) {
  const { canvas, pad, density } = sprite;
  const { size } = word;
  const width = canvas.width / density;
  const height = canvas.height / density;
  const left = word.x - pad;
  const top = word.y - word.ascent - pad;

  ctx.save();
  ctx.setTransform(matrix);
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingQuality = 'low';
  if (word.effect === 'ripple') {
    const strength = smoothstep((age - 0.72) / 0.7);
    const step = 3 / zoom;
    for (let y = 0; y < height; y += step) {
      const v = y / size;
      const shift = size * 0.05 * strength * (Math.sin(v * 8 + time * 4.4) + 0.5 * Math.sin(v * 15 - time * 3.1));
      const slice = Math.min(step, height - y);
      ctx.drawImage(
        canvas, 0, y * density, canvas.width, slice * density,
        left + shift, top + y, width, slice + 0.5 / zoom
      );
    }
  } else {
    const strength = easeOut(clamp((age - 0.72) / 0.35));
    const cuts = [0, 0.4, 0.56, 0.74, 1];
    const shifts = [0.055, -0.05, 0.07, -0.035];
    shifts.forEach((shift, j) => {
      const from = cuts[j];
      const share = cuts[j + 1] - from;
      ctx.drawImage(
        canvas, 0, from * canvas.height, canvas.width, share * canvas.height,
        left + shift * size * strength, top + from * height + (j - 1.5) * size * 0.012 * strength,
        width, share * height
      );
    });
  }
  ctx.restore();
}

// Contours that spread out from the word.
function drawEcho(ctx, word, matrix, font, fontScale, edges, age, alpha) {
  const centerX = word.x + word.width / 2;
  const centerY = word.y - word.ascent * 0.45;
  ctx.save();
  ctx.font = font;
  ctx.letterSpacing = '0px';
  ctx.strokeStyle = word.color;
  ctx.lineWidth = (word.size * 0.012) / fontScale;
  for (let j = 0; j < 3; j++) {
    const p = ((age - 0.5) * 0.55 + j / 3) % 1;
    ctx.globalAlpha = alpha * 0.34 * Math.sin(Math.PI * p) * (1 - p * 0.6);
    const ring = matrix.translate(centerX, centerY).scale(1 + 0.42 * p).translate(-centerX, -centerY);
    word.letters.forEach((letter, i) => {
      ctx.setTransform(ring.translate(word.x + edges[i], word.y).scale(fontScale));
      ctx.strokeText(letter, 0, 0);
    });
  }
  ctx.restore();
}

// A line through the word or a circle around it, drawn by hand.
function drawMark(ctx, word, matrix, age, alpha) {
  const { size } = word;
  const progress = smoothstep((age - 0.5) / 0.55);
  const color = word.color === CORAL ? CREAM : CORAL;
  ctx.save();
  ctx.setTransform(matrix);
  ctx.globalAlpha = alpha;
  if (word.effect === 'strike') {
    ctx.fillStyle = color;
    ctx.translate(word.x - size * 0.06, word.y - word.ascent * 0.36);
    ctx.rotate(-0.025);
    ctx.fillRect(0, 0, (word.width + size * 0.12) * progress, size * 0.075);
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = size * 0.035;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(
      word.x + word.width / 2, word.y - word.ascent * 0.45 + size * 0.02,
      word.width / 2 + size * 0.2, word.ascent * 0.5 + size * 0.24,
      -0.05, -2.2, -2.2 + 6.75 * progress
    );
    ctx.stroke();
  }
  ctx.restore();
}

function drawCursor(ctx, word, matrix, x, alpha) {
  ctx.save();
  ctx.setTransform(matrix);
  ctx.globalAlpha = alpha * 0.9;
  ctx.fillStyle = CREAM;
  ctx.fillRect(x, word.y - word.size * 0.62, word.size * 0.05, word.size * 0.74);
  ctx.restore();
}

//   frame   { ctx, ink, sprites, rhythm, scale, time }
//   options { alpha, running: part of a long row, exit, arc: radius of a bent row }
export function drawWord(frame, word, camera, { alpha = 1, running = false, exit = null, arc = 0 } = {}) {
  const { ctx, ink, sprites, rhythm, scale, time } = frame;
  const { size, letters } = word;
  const zoom = camera.zoom;
  if (size * zoom > 60000 || size * zoom < 3 || alpha < 0.004) return;

  const age = time - word.time + 0.2;
  if (age < (word.morphs ? -9 : -0.34)) return;

  const [screenX, screenY] = project(camera, word.x, word.y);
  const reach = word.width * zoom + size * zoom;
  if (screenX < -reach - 60 || screenX > WIDTH + reach) return;
  if (screenY < -reach - 300 || screenY > HEIGHT + reach + 300) return;
  if (running) {
    alpha *= clamp((screenX - 352) / 110 + 0.02);
    if (alpha < 0.01) return;
  }

  let base = wordMatrix(scale, camera);
  let { edges, fontScale, font } = word;
  if (word.stretch && age > -0.1) {
    const progress = easeInOut(clamp((age - 0.1) / word.stretchTime));
    if (progress < 1) {
      const fonts = stretchFonts(word);
      const position = progress * STRETCH_STEPS;
      const step = Math.floor(position);
      const current = fonts[step];
      const next = fonts[step + 1];
      font = current.font;
      fontScale = current.scale;
      edges = current.edges.map((edge, i) => lerp(edge, next.edges[i], position - step));
    }
  }
  if (age < 0 && !word.morphs) return;

  const centerX = word.x + word.width / 2;
  const centerY = word.y - word.ascent * 0.45;
  const pose = wordPose(word, age, time, rhythm);
  const { settled } = pose;
  if (pose.angle) {
    base = base
      .translate(centerX, centerY - word.ascent * 0.5)
      .rotate(pose.angle)
      .translate(-centerX, -centerY + word.ascent * 0.5);
  }

  const sliced = word.effect === 'ripple' || word.effect === 'crack';
  if (sliced && age > 0.72 && !exit && !arc && !word.stretch && !word.morphs) {
    const sprite = sprites.get(word, zoom, scale);
    const matrix = base;
    ink.later(() => drawSprite(ctx, word, sprite, matrix, age, time, zoom, alpha * pose.alpha));
    return;
  }

  const glyphs = [];
  let typed = -1;
  for (let i = 0; i < letters.length; i++) {
    if (exit && word.lent?.[i]) continue;
    const width = edges[i + 1] - edges[i];
    const morph = word.morphs?.[i];
    if (morph && drawMorph(ink, ctx, word, i, base, font, fontScale, width, time, alpha)) continue;
    if (!morph && age <= 0) continue;

    const letter = {
      text: letters[i],
      width,
      x: word.x + edges[i] + width / 2,
      y: word.y,
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      alpha: 1,
      pivot: 0.3, // height of the point the letter turns around, in em
      color: undefined,
      haze: 0,
    };
    applyEffect(letter, i, word, age, time, settled, rhythm);
    if (!morph) {
      if (!applyEntrance(letter, i, word, age)) continue;
      if (word.entrance === 'type') typed = i;
      if (letter.haze) {
        const matrix = base
          .translate(letter.x, letter.y - size * 0.3)
          .scale(letter.scaleX)
          .translate(-width / 2, size * 0.3)
          .scale(fontScale);
        ink.glowLetter(word, letter.text, matrix, alpha * letter.haze, font);
      }
    }
    if (exit) applyExit(letter, i, word, exit);

    let grow = 1;
    let x = centerX + (letter.x - centerX) * pose.zoom;
    let y = centerY + (letter.y - centerY) * pose.zoom;
    if (exit?.kind === 'through') {
      grow = 1 + 0.38 * smoothstep(exit.progress);
      x = exit.center[0] + (x - exit.center[0]) * grow;
      y = exit.center[1] + (y - exit.center[1]) * grow;
    }
    if (arc) {
      const angle = x / arc;
      const radius = arc + (word.y - y);
      letter.angle += angle * DEGREES;
      x = radius * Math.sin(angle);
      y = word.y + arc - radius * Math.cos(angle);
    }
    if (letter.alpha < 0.004) continue;

    const matrix = base
      .translate(x, y)
      .rotate(letter.angle)
      .translate(0, -size * letter.pivot * pose.zoom * grow)
      .scale(pose.zoom * letter.scaleX * grow, pose.zoom * letter.scaleY * grow)
      .translate(-width / 2, size * letter.pivot)
      .scale(fontScale);
    glyphs.push([letter.text, matrix, letter.alpha * pose.alpha, letter.color]);
  }

  const matrix = base;
  if (word.effect === 'echo' && settled > 0 && !exit && !arc) {
    ink.later(() => drawEcho(ctx, word, matrix, font, fontScale, edges, age, alpha * settled));
  }
  if (glyphs.length) {
    const heat = exit ? pose.heat * 0.4 : pose.heat;
    ink.letters(ctx, word, glyphs, { alpha, heat, font, outline: word.outline });
  }
  if (word.entrance === 'type' && !exit && age > 0) {
    const typingTime = letters.length * Math.min(0.075, 0.4 / letters.length);
    const blink = Math.floor(age * 3.4) % 2 === 0;
    if (age < typingTime || (age < typingTime + 0.9 && blink)) {
      const x = word.x + edges[typed + 1] + size * 0.05;
      ink.later(() => drawCursor(ctx, word, matrix, x, alpha));
    }
  }
  if ((word.effect === 'strike' || word.effect === 'circle') && age > 0.5 && !arc) {
    const opacity = alpha * (exit ? 1 - smoothstep(exit.progress * 1.6) : 1);
    if (opacity > 0.01) ink.later(() => drawMark(ctx, word, matrix, age, opacity));
  }
}

// A line rolled into a wheel. It turns so that the sung letter is always on top.
export function drawRing(frame, scene, camera, { alpha = 1, exit = null } = {}) {
  const { ctx, ink, rhythm, scale, time } = frame;
  if (camera.zoom > 60 || camera.zoom < 0.02 || alpha < 0.004) return;

  scene.ringLetters ??= scene.words.flatMap((word) =>
    word.letters.map((text, i) => ({
      text,
      word,
      index: i,
      offset: word.offset + (word.edges[i] + word.edges[i + 1]) / 2,
      width: word.edges[i + 1] - word.edges[i],
      time: word.time - 0.2 + i * Math.min(0.045, 0.22 / word.letters.length),
    }))
  );
  const letters = scene.ringLetters;
  if (time < letters[0].time - 0.1) return;

  const offsetAt = (t) => {
    let previous = letters[0];
    if (t <= previous.time) return previous.offset;
    for (const letter of letters) {
      if (letter.time > t) {
        const progress = (t - previous.time) / Math.max(0.01, letter.time - previous.time);
        return lerp(previous.offset, letter.offset, progress);
      }
      previous = letter;
    }
    return previous.offset + (t - previous.time) * 62;
  };
  // Averaging over a short window makes the turning even.
  let turned = 0;
  for (let j = -4; j <= 4; j++) turned += offsetAt(time + j * 0.05) / 9;

  const base = wordMatrix(scale, camera).scale(1 + 0.018 * rhythm.hit(time, 0));
  for (const word of scene.words) {
    const glyphs = [];
    let heat = 0;
    for (const letter of letters) {
      if (letter.word !== word) continue;
      const progress = clamp((time - letter.time) / 0.44);
      if (progress <= 0) continue;
      const arrived = spring(progress);
      const angle = ((letter.offset - turned) / scene.radius) * DEGREES + 32;
      const fly = exit ? easeInOut(exit.progress) * 150 * (0.4 + noise(word, letter.index, 8)) : 0;
      const height =
        scene.radius +
        (1 - arrived) * word.size * 0.7 +
        word.size * 0.07 * rhythm.hit(time, letter.index) +
        fly;
      heat = Math.max(heat, Math.exp(-Math.max(0, time - letter.time) * 1.9));
      const matrix = base
        .rotate(angle)
        .translate(0, -height)
        .rotate((1 - arrived) * 12)
        .scale(lerp(0.6, 1, arrived))
        .translate(-letter.width / 2, 0)
        .scale(word.fontScale);
      glyphs.push([letter.text, matrix, clamp(progress * 2)]);
    }
    if (glyphs.length) {
      const opacity = exit ? alpha * (1 - smoothstep(exit.progress * 1.2)) : alpha;
      ink.letters(ctx, word, glyphs, { alpha: opacity, heat });
    }
  }
}
