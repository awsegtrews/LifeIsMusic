// Pieces shared by the player and the home page: covers with a shadow, reflections, fades.
import { createCanvas } from '../util.js';
import { HEIGHT, WATERLINE, WIDTH } from './geometry.js';
import { COVER } from './shaders.js';
import { renderShader } from './webgl.js';

// A picture for songs without a cover. The same number always gives the same picture.
export function paintCover(number) {
  const canvas = createCanvas(1000);
  const picture = renderShader(COVER, 1000, 1000, { kind: number % 8, image: createCanvas(4) });
  canvas.getContext('2d').drawImage(picture, 0, 0);
  return canvas;
}

// A strongly blurred copy of a cover, made by scaling it down and up again.
export function blurCover(cover) {
  const small = createCanvas(16);
  const smallCtx = small.getContext('2d');
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(cover, 0, 0, 16, 16);
  const canvas = createCanvas(256);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, -24, -24, 304, 304);
  return canvas;
}

export function fadeBottom(ctx, rgb, from) {
  const gradient = ctx.createLinearGradient(0, from, 0, HEIGHT);
  gradient.addColorStop(0, `rgba(${rgb},0)`);
  gradient.addColorStop(0.62, `rgba(${rgb},.88)`);
  gradient.addColorStop(1, `rgba(${rgb},.97)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, from, WIDTH, HEIGHT - from);
}

// The shadow is blurred once. Afterwards it only moves away from the light.
let shadow;
function shadowImage() {
  if (!shadow) {
    shadow = createCanvas(256);
    const ctx = shadow.getContext('2d');
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetX = 1000;
    ctx.fillRect(52 - 1000, 52, 152, 152);
  }
  return shadow;
}

export function drawCover(ctx, image, x, y, size, light, quality = 'high') {
  const dx = x + size / 2 - light[0];
  const dy = y + size / 2 - light[1];
  const distance = Math.hypot(dx, dy) || 1;
  const k = size / 152;
  ctx.save();
  ctx.globalAlpha *= 0.85;
  ctx.drawImage(
    shadowImage(), x - 52 * k + (dx / distance) * 18, y - 52 * k + (dy / distance) * 12 + 16, 256 * k, 256 * k
  );
  ctx.restore();
  ctx.imageSmoothingQuality = quality;
  ctx.drawImage(image, x, y, size, size);
  ctx.strokeStyle = 'rgba(255,255,255,.09)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
}

// Mirrors everything above the waterline into the water, line by line.
export function drawReflection(ctx, source, scale, time) {
  const depth = 150;
  const step = 2;
  ctx.save();
  for (let j = 0; j < depth; j += step) {
    const f = j / depth;
    const sourceY = WATERLINE - j * 1.18 - step;
    if (sourceY < 0) break;
    const swing = 1.2 + f * 13;
    const shift =
      Math.sin(j * 0.34 * (1.25 - f * 0.75) + time * 2.6) * swing * 0.55 +
      Math.sin(j * 0.13 - time * 1.7 + 2) * swing * 0.6;
    const shimmer = 0.62 + 0.38 * Math.sin(j * 0.55 * (1.2 - f * 0.6) - time * 3.1);
    ctx.globalAlpha = 0.62 * Math.pow(1 - f, 1.35) * shimmer;
    ctx.drawImage(
      source, 0, sourceY * scale, WIDTH * scale, step * 1.18 * scale,
      shift, WATERLINE + j, WIDTH, step
    );
  }
  ctx.restore();
}
