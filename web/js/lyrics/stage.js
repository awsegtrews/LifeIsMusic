// The lyric player: keeps the current song and paints any moment of it.
import { backOut, clamp, createCanvas, easeInOut, lerp, smoothstep } from '../util.js';
import { cameraAt, glide, lastWhere, project } from './camera.js';
import { ruler } from './fonts.js';
import { FOCUS_X, HEIGHT, WATERLINE, WIDTH } from './geometry.js';
import { Ink } from './ink.js';
import { buildScenes, buildShore } from './layout.js';
import { linearRgb, rgb } from './palette.js';
import { Rhythm } from './rhythm.js';
import { blurCover, drawCover, drawReflection, fadeBottom } from './scenery.js';
import { GRAPHITE, NIGHT, SEA } from './shaders.js';
import { keepTexture, releaseTexture, renderShader } from './webgl.js';
import { SpriteCache, drawRing, drawWord } from './words.js';

// Cover position [x, y, size] on the home page and in the open player.
const COVER_PATH = {
  dust: [[372, 92, 356], [48, 124, 392]],
  water: [[430, WATERLINE - 380, 380], [48, WATERLINE - 372, 372]],
  graphite: [[34, 140, 404], [48, 124, 392]],
};

// Light and colour move to a word slightly before it is sung.
const ANTICIPATION = 0.14;

export class LyricStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scale = 1;
    this.style = 'dust';
    this.song = { title: 'LifeIsMusic', artist: '', album: '', duration: 30 };
    this.lines = [];
    this.rhythm = new Rhythm();
    this.ink = new Ink(this);
    this.sprites = new SpriteCache();
    this.snapshot = null; // what the page looked like before the player opened
    this.layouts = {};
    this.layer = null;
  }

  // Position of the cover in the open player, for the video that takes its place.
  get coverRect() {
    return COVER_PATH[this.style][1];
  }

  resize(scale) {
    this.scale = scale;
    this.canvas.width = Math.round(WIDTH * scale);
    this.canvas.height = Math.round(HEIGHT * scale);
    this.layer = null;
    this.snapshot = null;
    this.sharpCover = null;
    this.sprites.clear();
  }

  // The previous cover is freed, so memory does not grow from song to song.
  setSong(song, cover, { coverHidden = false } = {}) {
    this.song = song;
    this.cover = cover;
    this.coverHidden = coverHidden;
    this.sharpCover = null;
    this.titleImage = null;
    releaseTexture(this.backdrop);
    this.backdrop = blurCover(cover);
    keepTexture(this.backdrop);
    this.setLines([], []);
  }

  // Without beats the previous rhythm stays.
  setLines(lines, beats) {
    this.lines = lines;
    if (beats) this.rhythm = new Rhythm(beats);
    this.layouts = {};
    this.sprites.clear();
    this.build();
  }

  setStyle(style) {
    this.style = style;
    this.build();
  }

  build() {
    if (!this.layouts[this.style]) {
      if (this.style === 'water') this.layouts.water = { words: buildShore(this.lines, this.song) };
      else {
        const scenes = buildScenes(this.lines, this.song, this.style);
        this.layouts[this.style] = { scenes, words: scenes.flatMap((scene) => scene.words) };
      }
    }
    this.scenes = this.layouts[this.style].scenes;
    this.words = this.layouts[this.style].words;
  }

  wordIndexAt(time) {
    return lastWhere(this.words.length, (i) => this.words[i].time - ANTICIPATION <= time, -1);
  }

  tintAt(time, duration) {
    return glide(this.words, time, (word) => (word.linear ??= linearRgb(word.color)), ANTICIPATION, duration);
  }

  glowAt(time) {
    const index = this.wordIndexAt(time);
    let flash = 0;
    if (index >= 0) {
      const age = time - this.words[index].time + ANTICIPATION;
      flash = smoothstep(age / 0.12) * Math.exp(-Math.max(0, age - 0.12) * 3.4);
    }
    return 0.22 + 0.42 * flash + 0.55 * this.rhythm.at(time);
  }

  fill(picture) {
    this.ctx.drawImage(picture, 0, 0, this.canvas.width, this.canvas.height);
  }

  takeSnapshot() {
    this.snapshot = createCanvas(this.canvas.width, this.canvas.height);
    this.snapshot.getContext('2d').drawImage(this.canvas, 0, 0);
  }

  // "opening" goes from 0, the page behind the player, to 1, the player itself.
  draw(time, opening = 1) {
    const { ctx, scale } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    const [from, to] = COVER_PATH[this.style];
    const progress = easeInOut(opening);
    const cover = from.map((value, i) => lerp(value, to[i], progress));
    this.ink.begin();
    if (this.style === 'water') this.drawWater(time, opening, cover);
    else this.drawScenes(time, opening, cover);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  drawOldPage(opening) {
    if (opening >= 1 || !this.snapshot) return;
    this.ctx.globalAlpha = 1 - clamp(opening * 2);
    this.ctx.drawImage(this.snapshot, 0, 0, WIDTH, HEIGHT);
    this.ctx.globalAlpha = 1;
  }

  // ---- dust and graphite

  drawScenes(time, opening, cover) {
    const { ctx, scale, canvas } = this;
    const view = cameraAt(this.scenes, time);
    const light = glide(this.words, time, (word) => this.lightOn(word, view), ANTICIPATION, 0.8);
    const uniforms = {
      tint: this.tintAt(time, 0.8),
      light: [light[0] / HEIGHT, light[1] / HEIGHT],
      glow: this.glowAt(time),
      time,
    };
    if (this.style === 'dust') {
      // Soft enough to be rendered at half the size.
      this.fill(renderShader(NIGHT, canvas.width / 2, canvas.height / 2, { ...uniforms, image: this.backdrop }));
    } else {
      this.fill(renderShader(GRAPHITE, canvas.width, canvas.height, uniforms));
    }
    ctx.scale(scale, scale);
    this.drawTitle(time);

    const frame = { ctx, ink: this.ink, sprites: this.sprites, rhythm: this.rhythm, scale, time };
    const { scene } = view;
    if (view.before && view.progress < 1) this.drawLeaving(frame, this.scenes[view.index - 1], view);
    if (scene.kind === 'ring') drawRing(frame, scene, view.camera);
    else {
      const running = scene.kind === 'run' && view.progress >= 1;
      for (const word of scene.words) drawWord(frame, word, view.camera, { running, arc: scene.arc });
    }
    this.ink.flush(ctx);

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    fadeBottom(ctx, '5,5,6', 560);
    this.drawOldPage(opening);
    if (!this.coverHidden) drawCover(ctx, this.playerCover(), ...cover, light, 'low');
  }

  // The old line while the camera is already on its way to the new one.
  drawLeaving(frame, previous, { scene, before, progress }) {
    let alpha = 1;
    if (scene.via === 'dive') alpha = 1 - clamp((progress - 0.8) / 0.2);
    if (scene.via === 'out') alpha = 1 - smoothstep((progress - 0.35) / 0.6);

    let exit = null;
    if (scene.exit) {
      const { placement } = scene;
      const cos = Math.cos(placement.angle);
      const sin = Math.sin(placement.angle);
      const { centerX, centerY } = scene.words[0];
      exit = {
        kind: scene.exit,
        progress: clamp((frame.time - scene.start + scene.lead) / scene.exitTime),
        toward: [
          placement.x + placement.scale * (centerX * cos - centerY * sin),
          placement.y + placement.scale * (centerX * sin + centerY * cos),
        ],
        center: [before.x, before.y],
      };
    }
    if (previous.kind === 'ring') {
      drawRing(frame, previous, before, { alpha, exit });
      return;
    }
    const count = previous.words.length;
    for (const word of previous.words) {
      // Words go one after another.
      const wordExit = exit && {
        ...exit,
        progress: count > 1 ? clamp(exit.progress * 1.55 - (0.55 * word.index) / (count - 1)) : exit.progress,
      };
      drawWord(frame, word, before, { alpha, exit: wordExit, arc: previous.arc });
    }
  }

  lightOn(word, view) {
    let camera = null;
    if (word.scene === view.index) camera = view.camera;
    else if (word.scene === view.index - 1) camera = view.before;
    if (!camera) return [FOCUS_X, 330];
    const scene = this.scenes[word.scene];
    const [x, y] =
      scene.kind === 'ring'
        ? project(camera, 60, -scene.radius * 0.75)
        : project(camera, word.centerX, word.centerY);
    return [clamp(x, 420, 1300), clamp(y, -80, 700)];
  }

  // Outlined song title that slowly passes by at the bottom.
  drawTitle(time) {
    const { ctx } = this;
    if (!this.titleImage) {
      const title = this.song.title.slice(0, 44).toUpperCase();
      ruler.font = '800 230px W112';
      ruler.letterSpacing = '-6px';
      const image = createCanvas(ruler.measureText(title).width + 20, 200);
      const imageCtx = image.getContext('2d');
      imageCtx.font = ruler.font;
      imageCtx.letterSpacing = '-6px';
      imageCtx.strokeStyle = 'rgba(247,236,198,.055)';
      imageCtx.lineWidth = 1.4;
      imageCtx.strokeText(title, 6, 184);
      this.titleImage = image;
    }
    ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(this.titleImage, 440 - ((time * 22) % (440 + this.titleImage.width)), 480);
  }

  // The cover in its final size, scaled only once.
  playerCover() {
    if (!this.sharpCover) {
      const size = Math.round(404 * this.scale);
      this.sharpCover = createCanvas(size);
      const ctx = this.sharpCover.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.cover, 0, 0, size, size);
    }
    return this.sharpCover;
  }

  // ---- water

  drawWater(time, opening, cover) {
    const { ctx, scale, canvas, words } = this;
    this.layer ??= createCanvas(canvas.width, canvas.height);
    const layer = this.layer.getContext('2d');
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.clearRect(0, 0, canvas.width, canvas.height);

    const [cameraX] = glide(words, time, (word) => [word.x + word.width / 2], 0.34, 0.56);
    const screenX = (word) => FOCUS_X - 10 + word.x - cameraX;
    const [lightX] = glide(
      words, time, (word) => [clamp(screenX(word) + word.width / 2, -100, 1400)], ANTICIPATION, 0.6
    );
    const sea = renderShader(SEA, canvas.width * 0.7, canvas.height * 0.7, {
      tint: this.tintAt(time, 0.5),
      light: [lightX / WIDTH, 0],
      glow: this.glowAt(time),
      time,
      horizon: WATERLINE / HEIGHT,
    });
    this.fill(sea);

    const current = Math.max(0, this.wordIndexAt(time));
    for (const word of words.slice(Math.max(0, current - 9), current + 3)) {
      this.drawFloatingWord(layer, word, screenX(word), time);
    }
    this.ink.flush(layer);

    // Whatever is still under water is cut off, and the letters get darker towards the surface.
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.clearRect(0, Math.round(WATERLINE * scale), canvas.width, canvas.height);
    layer.setTransform(scale, 0, 0, scale, 0, 0);
    const shade = layer.createLinearGradient(0, WATERLINE - 170, 0, WATERLINE);
    shade.addColorStop(0, 'rgba(3,6,9,0)');
    shade.addColorStop(1, 'rgba(3,6,9,.26)');
    layer.globalCompositeOperation = 'source-atop';
    layer.fillStyle = shade;
    layer.fillRect(0, WATERLINE - 170, WIDTH, 170);
    layer.globalCompositeOperation = 'source-over';

    layer.imageSmoothingQuality = 'high';
    if (this.coverHidden) layer.drawImage(this.cover, 0, 218, 1000, 564, 48, WATERLINE - 221, 392, 221);
    else layer.drawImage(this.cover, cover[0], cover[1], cover[2], cover[2]);

    ctx.scale(scale, scale);
    drawReflection(ctx, this.layer, scale, time);
    this.drawOldPage(opening);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.layer, 0, 0);
    ctx.scale(scale, scale);
    this.drawWaterline(rgb(words[current].color), lightX);
    fadeBottom(ctx, '3,6,9', 580);
  }

  // A word comes up from the water letter by letter and later goes down again.
  drawFloatingWord(layer, word, x, time) {
    const age = time - word.time + 0.12;
    if (age < -0.3 || x > WIDTH + 40 || x + word.width < -40) return;
    const alpha = clamp((x - 366) / 90 + 0.02);
    if (alpha < 0.01) return;

    const height = word.size * 1.05;
    const delay = Math.min(0.03, 0.15 / word.letters.length);
    const heat = Math.exp(-Math.max(0, age - 0.1) * 1.5);
    const brightness = lerp(0.8, 1, heat);
    const glyphs = word.letters.map((letter, i) => {
      const risen = backOut(clamp((age + 0.1 - i * delay) / 0.34), 1.9);
      const sunk = easeInOut(clamp((time - word.sinkAt - 0.05 - (i % 3) * 0.1) / 0.9));
      const beat = word.size * 0.08 * this.rhythm.hit(time, i) * (1 - sunk) * clamp(age * 3);
      const y = WATERLINE + height * (1 - risen) + height * sunk + Math.sin(time * 1.5 + i) * 1.2 - beat;
      const matrix = new DOMMatrix([this.scale, 0, 0, this.scale, 0, 0])
        .translate(x + word.edges[i], y)
        .scale(word.fontScale);
      return [letter, matrix, 1];
    });
    const fill = `rgb(${rgb(word.color).map((v) => (v * brightness) | 0)})`;
    this.ink.letters(layer, word, glyphs, { alpha, heat, fill });
  }

  drawWaterline(color, lightX) {
    const { ctx } = this;
    const line = ctx.createLinearGradient(0, 0, WIDTH, 0);
    line.addColorStop(0, 'rgba(220,215,190,.10)');
    line.addColorStop(clamp(lightX / WIDTH, 0.05, 0.95), `rgba(${color},.55)`);
    line.addColorStop(1, 'rgba(220,215,190,.08)');
    ctx.fillStyle = line;
    ctx.fillRect(0, WATERLINE - 0.5, WIDTH, 1);
  }
}
