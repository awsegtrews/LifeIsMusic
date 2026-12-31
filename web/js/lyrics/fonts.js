import { clamp, createCanvas, lerp } from '../util.js';

// San Francisco has a width axis. Canvas text cannot set it directly, so every width we need
// gets its own font family: W30, W34 … W150.
export const WIDTHS = [];
for (let width = 30; width <= 150; width += 4) WIDTHS.push(width);

export function registerFonts() {
  const style = document.createElement('style');
  style.textContent = WIDTHS.map(
    (w) => `@font-face{font-family:W${w};src:url(/fonts/SFNS.ttf);font-weight:1 1000;font-stretch:${w}%}`
  ).join('');
  document.head.append(style);
}

export const loadFonts = () =>
  Promise.all(
    [...WIDTHS.map((w) => `800 20px W${w}`), '500 20px NY', '600 20px NY', '600 20px SFW'].map((font) =>
      document.fonts.load(font, 'Aa Аа')
    )
  );

// A context that is only used to measure text.
export const ruler = createCanvas(8).getContext('2d');

export function measureText(text, font) {
  ruler.letterSpacing = '0px';
  ruler.font = font;
  return ruler.measureText(text).width;
}

// New York is measured at a fixed optical size, otherwise its letters change shape while they grow.
const NEW_YORK_SIZE = 30;

// The faces lyrics are set in. All of them come with macOS and have Cyrillic letters.
//   width, weight  axes of San Francisco     family  another font
//   spacing        letter spacing in em      caps    set in capitals
//   outline        drawn as a contour
export const FACES = [
  { family: 'American Typewriter', weight: 700 },
  { family: 'American Typewriter', weight: 300 },
  { family: 'Snell Roundhand', weight: 900, spacing: 0 },
  { family: 'Hoefler Text', slant: 'italic', weight: 400, spacing: -0.01 },
  { family: 'Baskerville', slant: 'italic', weight: 700, spacing: -0.01 },
  { family: 'Bradley Hand', weight: 700, spacing: 0 },
  { family: 'Helvetica Neue', weight: 100 },
  { family: 'Cochin', slant: 'italic', weight: 700, spacing: -0.01 },
  { family: 'Arial Black', weight: 400, spacing: -0.05 },
  { family: 'Trebuchet MS', slant: 'italic', weight: 700, spacing: -0.04 },
  { family: 'NY', weight: 600 },
  { weight: 840, width: 98 },
  { weight: 760, width: 126 },
  { weight: 900, width: 42 },
  { weight: 800, width: 118, outline: true },
  { family: 'Phosphate', weight: 400, spacing: 0, caps: true },
  { family: 'Impact', weight: 400, spacing: 0, caps: true },
  { family: 'DIN Condensed', weight: 700, spacing: 0, caps: true },
  { family: 'Copperplate', weight: 700, spacing: 0, caps: true },
  { weight: 860, width: 110, caps: true },
];

export const PLAIN_FACE = FACES[11];

// The nearest narrower family and the factor that brings the text to the exact width.
function widthFamily(text, width, weight) {
  const position = clamp((width - 30) / 4, 0, 30);
  const low = Math.floor(position);
  const high = Math.min(30, low + 1);
  const measure = (i) => measureText(text, `${weight} 100px W${WIDTHS[i]}`) / 100;
  const base = measure(low) || 1;
  const scale = position === low ? 1 : lerp(base, measure(high), position - low) / base;
  return [`W${WIDTHS[low]}`, scale];
}

// Sets the ruler to the font of a word and returns the scale the word has to be drawn with.
export function useWordFont(word, width = word.face.width, weight = word.face.weight) {
  const { face, size } = word;
  let fontSize = size;
  let scale = 1;
  if (face.family === 'NY') {
    ruler.font = `${weight} ${NEW_YORK_SIZE}px NY`;
    fontSize = NEW_YORK_SIZE;
    scale = size / NEW_YORK_SIZE;
  } else if (face.family) {
    ruler.font = `${face.slant || ''} ${weight} ${size}px "${face.family}"`;
  } else {
    const [family, fit] = widthFamily(word.text, width, weight);
    ruler.font = `${weight} ${size}px ${family}`;
    scale = fit;
  }
  ruler.letterSpacing = (face.spacing ?? -0.02) * fontSize + 'px';
  return scale;
}

// Left edge of every letter, plus the right edge of the last one.
export function letterEdges(word, scale) {
  const edges = [0];
  for (let i = 1; i <= word.letters.length; i++) {
    edges.push(ruler.measureText(word.letters.slice(0, i).join('')).width * scale);
  }
  return edges;
}

export function measureWord(word) {
  word.letters = [...word.text];
  const scale = word.stretch ? useWordFont(word, word.stretch.to, word.stretch.toWeight) : useWordFont(word);
  const box = ruler.measureText(word.text);
  word.font = ruler.font;
  word.fontScale = scale;
  word.edges = letterEdges(word, scale);
  word.width = word.edges.at(-1);
  word.ascent = box.actualBoundingBoxAscent * scale;
  word.descent = Math.max(0, box.actualBoundingBoxDescent * scale);
  return word;
}

// Fonts of the same size look different in height. Brings their small letters to one level.
export function levelFaces() {
  for (const face of FACES) {
    const sample = measureWord({ text: face.caps ? 'H' : 'x', face, size: 100 });
    face.level = clamp((face.caps ? 64 : 50) / sample.ascent, 0.7, 1.6);
  }
}

const LETTERS_WITH_HOLES = /[abdegopqABDOPQR0689абдеєоруфюяАБДОРФЮ]/;

// Finds the largest closed hole in the letters of a word (o, e, a, d…). The camera dives through it.
export function largestHole(word) {
  const size = 96;
  const side = size * 2;
  const originX = 30;
  const originY = 130;
  const ctx = createCanvas(side).getContext('2d', { willReadFrequently: true });
  let best = null;

  word.letters.forEach((letter, index) => {
    if (!LETTERS_WITH_HOLES.test(letter)) return;
    const scale = useWordFont({ ...word, size });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, side, side);
    ctx.font = ruler.font;
    ctx.setTransform(scale, 0, 0, scale, originX, originY);
    ctx.fillText(letter, 0, 0);

    const pixels = ctx.getImageData(0, 0, side, side).data;
    const EMPTY = 0, INK = 1, OUTSIDE = 2;
    const mask = new Uint8Array(side * side);
    for (let p = 0; p < mask.length; p++) mask[p] = pixels[p * 4 + 3] > 60 ? INK : EMPTY;

    // Everything reachable from the corner is outside. What stays empty is a hole.
    const queue = [0];
    mask[0] = OUTSIDE;
    while (queue.length) {
      const p = queue.pop();
      const x = p % side;
      for (const next of [p - side, p + side, x ? p - 1 : -1, x < side - 1 ? p + 1 : -1]) {
        if (next >= 0 && next < mask.length && mask[next] === EMPTY) {
          mask[next] = OUTSIDE;
          queue.push(next);
        }
      }
    }

    // Distance to the nearest edge, in two passes. Its maximum is the centre of the hole.
    const distance = new Float32Array(mask.length);
    for (let p = 0; p < mask.length; p++) distance[p] = mask[p] ? 0 : 1000;
    for (let y = 1; y < side; y++) {
      for (let x = 1; x < side; x++) {
        const p = y * side + x;
        distance[p] = Math.min(
          distance[p], distance[p - 1] + 1, distance[p - side] + 1, distance[p - side - 1] + 1.41
        );
      }
    }
    for (let y = side - 2; y >= 0; y--) {
      for (let x = side - 2; x >= 0; x--) {
        const p = y * side + x;
        distance[p] = Math.min(
          distance[p], distance[p + 1] + 1, distance[p + side] + 1, distance[p + side + 1] + 1.41
        );
        const radius = (distance[p] * word.size) / size;
        if (mask[p] === EMPTY && distance[p] < 1000 && (!best || radius > best.radius)) {
          best = {
            radius,
            x: word.x + word.edges[index] + ((x - originX) * word.size) / size,
            y: word.y + ((y - originY) * word.size) / size,
          };
        }
      }
    }
  });
  return best;
}
