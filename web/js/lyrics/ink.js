// Draws letters with a soft glow. The glow is painted into a small canvas and stretched back,
// which costs far less than a real blur.
import { createCanvas } from '../util.js';
import { HEIGHT, WIDTH } from './geometry.js';

const GLOW_SCALE = 0.16;

export class Ink {
  constructor(stage) {
    this.stage = stage;
    this.queue = [];
    this.glow = createCanvas(Math.round(WIDTH * GLOW_SCALE * 2), Math.round(HEIGHT * GLOW_SCALE * 2));
    this.glowCtx = this.glow.getContext('2d');
    this.half = createCanvas(Math.round(WIDTH * GLOW_SCALE), Math.round(HEIGHT * GLOW_SCALE));
    this.sum = createCanvas(this.glow.width, this.glow.height);
    this.outline = null;
  }

  begin() {
    this.queue = [];
    const ctx = this.glowCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.glow.width, this.glow.height);
    ctx.letterSpacing = '0px';
  }

  // Letters are painted after the glow of the whole frame is ready.
  //   glyphs   [text, matrix, alpha, color?]
  //   heat     how strongly the word glows, 0 to 1
  letters(ctx, word, glyphs, { alpha = 1, heat = 0, font = word.font, fill, outline } = {}) {
    if (heat > 0.04) {
      for (const [text, matrix, opacity] of glyphs) {
        this.glowLetter(word, text, matrix, Math.min(1, heat * 0.62) * alpha * opacity, font);
      }
    }
    this.queue.push(() => this.paint(ctx, word, glyphs, { alpha, heat, font, fill, outline }));
  }

  glowLetter(word, text, matrix, alpha, font) {
    const ctx = this.glowCtx;
    const scale = (GLOW_SCALE * 2) / this.stage.scale;
    ctx.font = font;
    ctx.fillStyle = word.color;
    ctx.globalAlpha = alpha;
    ctx.setTransform(new DOMMatrix([scale, 0, 0, scale, 0, 0]).multiply(matrix));
    ctx.fillText(text, 0, 0);
  }

  later(draw) {
    this.queue.push(draw);
  }

  flush(ctx) {
    const half = this.half.getContext('2d');
    half.clearRect(0, 0, this.half.width, this.half.height);
    half.imageSmoothingQuality = 'medium';
    half.drawImage(this.glow, 0, 0, this.half.width, this.half.height);

    const sum = this.sum.getContext('2d');
    sum.imageSmoothingQuality = 'medium';
    sum.globalCompositeOperation = 'copy';
    sum.globalAlpha = 0.9;
    sum.drawImage(this.half, 0, 0, this.sum.width, this.sum.height);
    sum.globalCompositeOperation = 'lighter';
    sum.globalAlpha = 0.5;
    sum.drawImage(this.glow, 0, 0);

    const { scale } = this.stage;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.sum, 0, 0, WIDTH, HEIGHT);
    ctx.restore();

    for (const draw of this.queue) draw();
    this.queue = [];
  }

  paint(ctx, word, glyphs, { alpha, heat, font, fill, outline }) {
    let opacity = alpha;
    if (outline) {
      this.paintOutline(ctx, word, glyphs, alpha, font);
      if (heat < 0.05) return;
      // While the word is being sung its contour is filled.
      opacity = alpha * heat * 0.85;
      fill = undefined;
    }
    ctx.save();
    ctx.font = font;
    ctx.letterSpacing = '0px';
    ctx.fillStyle = fill || word.color;
    for (const [text, matrix, glyphAlpha, color] of glyphs) {
      if (color) ctx.fillStyle = color;
      ctx.globalAlpha = opacity * glyphAlpha;
      ctx.setTransform(matrix);
      ctx.fillText(text, 0, 0);
    }
    ctx.restore();
  }

  paintOutline(ctx, word, glyphs, alpha, font) {
    const { canvas } = this.stage;
    if (!this.outline || this.outline.width !== canvas.width) {
      this.outline = createCanvas(canvas.width, canvas.height);
    }
    const layer = this.outline.getContext('2d');
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.globalCompositeOperation = 'source-over';
    layer.clearRect(0, 0, canvas.width, canvas.height);
    layer.font = font;
    layer.letterSpacing = '0px';
    layer.lineJoin = 'round';
    layer.strokeStyle = word.color;
    layer.lineWidth = (word.size * 0.042) / word.fontScale;
    layer.fillStyle = '#000';
    for (const [text, matrix, glyphAlpha] of glyphs) {
      layer.globalAlpha = glyphAlpha;
      layer.setTransform(matrix);
      layer.strokeText(text, 0, 0);
    }
    // Letters overlap, so their insides are cut out after all contours are drawn.
    layer.globalAlpha = 1;
    layer.globalCompositeOperation = 'destination-out';
    for (const [text, matrix] of glyphs) {
      layer.setTransform(matrix);
      layer.fillText(text, 0, 0);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.outline, 0, 0);
    ctx.restore();
  }
}
