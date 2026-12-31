// The home page: the mix of the day and a few others. Every lyric style has its own layout.
import { t } from '../i18n.js';
import { HEIGHT, WATERLINE, WIDTH } from '../lyrics/geometry.js';
import { CREAM, linearRgb } from '../lyrics/palette.js';
import { blurCover, drawCover, drawReflection, fadeBottom, paintCover } from '../lyrics/scenery.js';
import { GRAPHITE, NIGHT, SEA } from '../lyrics/shaders.js';
import { renderShader } from '../lyrics/webgl.js';
import { allMixes, fullMixTitle, mixTitle, mixes, songCount } from '../mixes.js';
import { isConnected } from '../soundcloud.js';
import { stage } from '../stage.js';
import { state } from '../state.js';
import { bestSource, coverCanvas } from '../tracks.js';
import { $, createCanvas, escapeHtml } from '../util.js';
import { isVideoVisible } from './frame.js';
import { icons } from './icons.js';
import { view } from './router.js';
import { connectForm } from './soundcloud.js';

const LIGHT = linearRgb(CREAM);

// ---- choosing mixes

let tiles = [];
let mixCount = 0;

function chooseTiles() {
  const all = allMixes();
  const get = (key) => all.find((list) => list.key === key);
  const similar = all.filter((list) => list.section === 'similar');
  const genre = all.find((list) => list.section === 'genres');
  const wanted = [
    get('day'), get('soundcloud'), get('new'), get('discover') || similar[1], similar[0], genre,
    get('gym') || get('forgotten'), similar[2], get('popular'),
    ...all.filter((list) => list.section === 'now'), // for somebody who has just started
  ];
  const usedCovers = new Set();
  mixCount = all.length;
  tiles = [...new Set(wanted.filter(Boolean))].slice(0, 9).map((list) => {
    const isNew = (track) => {
      const cover = track.cover || track.id;
      return !usedCovers.has(cover) && usedCovers.add(cover);
    };
    return {
      ...list,
      title: fullMixTitle(list),
      subtitle: list.subtitle || songCount(list.tracks.length),
      song: list.tracks.find(isNew) || list.tracks[0],
    };
  });
}

async function brightness(track) {
  const ctx = createCanvas(8).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(await coverCanvas(track, 120), 0, 0, 8, 8);
  const { data } = ctx.getImageData(0, 0, 8, 8);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
  return sum / 64 / 255;
}

// The page is dark, so the largest picture should not be an almost white cover.
async function chooseMainCover() {
  const [main, ...others] = tiles;
  const { daily } = mixes;
  if (!main || !daily) return;
  if (!daily.coverSong) {
    const used = new Set(others.map((tile) => tile.song.cover));
    const candidates = [];
    for (const track of main.tracks) {
      if (candidates.length > 6) break;
      if (!track.cover || used.has(track.cover)) continue;
      if (!candidates.some((other) => other.cover === track.cover)) candidates.push(track);
    }
    const levels = await Promise.all(candidates.map(brightness));
    const dark = levels.findIndex((level) => level < 0.5);
    const chosen = candidates[dark < 0 ? levels.indexOf(Math.min(...levels)) : dark] || main.song;
    daily.coverSong = chosen.id;
  }
  main.song = main.tracks.find((track) => track.id === daily.coverSong) || main.song;
}

// ---- pieces of the page

const box = (x, y, width, height) =>
  `left:${x}px;top:${y}px;width:${width}px` + (height ? `;height:${height}px` : '');

const allMixesLabel = () => t('home.allMixes', { count: mixCount });

const allMixesButton = (style) =>
  `<button id="all-mixes" class="button quiet" data-action="go" data-value="mixes" style="${style}">${allMixesLabel()}</button>`;

const playButton = (x, y, size) =>
  `<button class="play" data-action="play-mix" data-value="day" aria-label="${t('home.playMix')}" style="${box(x, y, size, size)}">${icons.play}</button>`;

const tileButton = (tile, x, y, width, height) =>
  `<button class="tile" data-action="open-mix" data-value="${escapeHtml(tile.key)}" aria-label="${escapeHtml(tile.title)}" style="${box(x, y, width, height)}"></button>`;

const recentButton = (track, index, x, y, size) =>
  `<button class="tile" data-action="play-recent" data-value="${index}" aria-label="${escapeHtml(track.title)}" style="${box(x, y, size, size)}"></button>`;

const caption = (tile, x, y, width) => `
  <div class="caption" style="${box(x, y, width)}">
    <div class="title">${escapeHtml(tile.title)}</div>
    <div class="subtitle">${escapeHtml(tile.subtitle)}</div>
  </div>`;

const waitingText = (x, y) =>
  `<div class="waiting" style="${box(x, y, 420)}">${t(mixes.offline ? 'home.offline' : 'home.collecting')}</div>`;

const shouldInvite = () => !isConnected() && !state.recent.length;

const inviteButton = (style) =>
  `<button class="button quiet" data-action="go" data-value="soundcloud" style="${style}">${t('soundcloud.connectMine')}</button>`;

function fillCanvas(picture) {
  stage.ctx.setTransform(1, 0, 0, 1, 0, 0);
  stage.ctx.globalAlpha = 1;
  stage.fill(picture);
  stage.ctx.scale(stage.scale, stage.scale);
}

const paintBackground = (shader, uniforms) =>
  fillCanvas(renderShader(shader, WIDTH * stage.scale, HEIGHT * stage.scale, { tint: LIGHT, ...uniforms }));

const cover = (track, size) => coverCanvas(bestSource(track), size);

// Splits "Wednesday mix" into two lines.
function twoLines(title, space) {
  const at = space === 'first' ? title.indexOf(' ') : title.lastIndexOf(' ');
  return `${escapeHtml(title.slice(0, at))}<br>${escapeHtml(title.slice(at + 1))}`;
}

// ---- layouts

let backdrop = null; // blurred main cover, lists use it too

async function drawDust(isCurrent) {
  const shown = tiles.slice(0, 5);
  const recent = state.recent.slice(0, 3);
  const covers = await Promise.all(shown.map((tile, i) => coverCanvas(tile.song, i ? 320 : 1000)));
  const recentCovers = await Promise.all(recent.map((track) => cover(track, 320)));
  if (!isCurrent()) return;

  backdrop = blurCover(covers[0] || paintCover(4));
  paintBackground(NIGHT, { light: [550 / HEIGHT, 270 / HEIGHT], glow: 0.42, time: 3, image: backdrop });
  const light = [430, -120];
  const places = [[372, 92, 356], [760, 92, 196], [988, 92, 214], [760, 366, 168], [988, 382, 196]];
  let html = '';

  const [day] = shown;
  if (day) {
    html += `
      <div class="day-title" style="${box(44, 88, 320)}">${twoLines(mixTitle(day))}</div>
      <div class="day-text" style="${box(46, 226, 270)}">${escapeHtml(day.subtitle)}</div>
      ${playButton(44, 306, 60)}
      ${allMixesButton('left:120px;top:317px')}`;
  } else html += waitingText(46, 100);

  shown.forEach((tile, i) => {
    const [x, y, size] = places[i];
    drawCover(stage.ctx, covers[i], x, y, size, light);
    html += tileButton(tile, x, y, size, size);
    if (i) html += caption(tile, x, y + size + 9, Math.max(size, 200));
  });
  if (recent.length) {
    html += `<div class="title" style="left:372px;top:482px">${t('home.recent')}</div>`;
    recent.forEach((track, i) => {
      drawCover(stage.ctx, recentCovers[i], 372 + i * 130, 520, 112, light);
      html += recentButton(track, i, 372 + i * 130, 520, 112);
    });
  } else if (shouldInvite()) {
    html += `<div class="invite" style="${box(372, 478, 356)}">${connectForm()}</div>`;
  }
  $('home').innerHTML = html;
}

async function drawWater(isCurrent) {
  const shown = tiles.slice(0, 5);
  const covers = await Promise.all(shown.map((tile, i) => coverCanvas(tile.song, i ? 320 : 1000)));
  if (!isCurrent()) return;

  const { ctx, scale } = stage;
  const layer = createCanvas(WIDTH * scale, HEIGHT * scale);
  const layerCtx = layer.getContext('2d');
  layerCtx.scale(scale, scale);
  layerCtx.imageSmoothingQuality = 'high';
  paintBackground(SEA, { light: [0.5, 0], glow: 0.85, time: 3.2, horizon: WATERLINE / HEIGHT });

  // Covers stand on the water, the ones at the sides are further from the light.
  const places = [[430, 380, 1], [186, 200, 0.74], [854, 200, 0.74], [34, 130, 0.5], [1076, 130, 0.5]];
  let html = '';
  covers.forEach((image, i) => {
    const [x, size, light] = places[i];
    layerCtx.drawImage(image, x, WATERLINE - size, size, size);
    layerCtx.fillStyle = `rgba(3,6,9,${1 - light})`;
    layerCtx.fillRect(x, WATERLINE - size, size, size);
  });
  drawReflection(ctx, layer, scale, 3.2);
  ctx.drawImage(layer, 0, 0, WIDTH, HEIGHT);
  fadeBottom(ctx, '3,6,9', 590);

  const [day] = shown;
  if (day) {
    html += `
      <div class="day-title serif" style="${box(34, 92, 380)}">${twoLines(mixTitle(day), 'first')}</div>
      <div class="day-text" style="${box(36, 226, 370)}">${escapeHtml(day.subtitle)}</div>
      ${playButton(1146, 98, 60)}
      ${allMixesButton('left:36px;top:251px;height:32px;padding:0 14px')}`;
    if (shouldInvite()) html += inviteButton('left:36px;top:293px;height:32px;padding:0 14px');
  } else html += waitingText(36, 100);

  shown.forEach((tile, i) => {
    const [x, size] = places[i];
    html += tileButton(tile, x, WATERLINE - size, size, size);
    if (i) html += caption(tile, x - 24, WATERLINE + 58, size + 48);
  });
  $('home').innerHTML = html;
}

function paintCard(image, x, y, width, height, isMain) {
  const { ctx, scale } = stage;
  const outline = () => {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 6);
  };
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.7)';
  ctx.shadowBlur = 34 * scale;
  ctx.shadowOffsetY = 14 * scale;
  ctx.fillStyle = '#000';
  outline();
  ctx.fill();
  ctx.restore();

  ctx.save();
  outline();
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  const visible = (image.width * width) / height;
  ctx.drawImage(image, (image.width - visible) / 2, 0, visible, image.width, x, y, width, height);
  if (!isMain) {
    ctx.fillStyle = 'rgba(8,8,10,.30)';
    ctx.fillRect(x, y, width, height);
  }
  const shade = ctx.createLinearGradient(0, y + height * (isMain ? 0.52 : 0.45), 0, y + height);
  shade.addColorStop(0, 'rgba(4,4,5,0)');
  if (isMain) {
    shade.addColorStop(0.55, 'rgba(4,4,5,.88)');
    shade.addColorStop(1, 'rgba(4,4,5,.97)');
  } else shade.addColorStop(1, 'rgba(4,4,5,.9)');
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, width, height);
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, width - 1, height - 1, 6);
  ctx.stroke();
}

async function drawGraphite(isCurrent) {
  const withVideo = isVideoVisible(); // the video needs the right side of the page
  const shown = tiles.slice(0, withVideo ? 5 : 7);
  const recent = withVideo ? state.recent.slice(0, 2) : [];
  const covers = await Promise.all(shown.map((tile) => coverCanvas(tile.song, 1000)));
  const recentCovers = await Promise.all(recent.map((track) => cover(track, 320)));
  if (!isCurrent()) return;

  paintBackground(GRAPHITE, { light: [0.52, 0.42], glow: 0.3, time: 0 });
  const top = 76;
  const height = 568;
  const mainWidth = 404;
  const gap = 13;
  const others = shown.length - 1;
  const free = 1172 - mainWidth - (withVideo ? 250 : 0) - gap * others;
  const narrow = others > 0 ? Math.min(230, free / others) : 0;
  let html = '';

  if (recent.length) {
    html += `<div class="title" style="left:984px;top:80px">${t('home.recent')}</div>`;
    recent.forEach((track, i) => {
      const x = 984 + i * 116;
      drawCover(stage.ctx, recentCovers[i], x, 112, 104, [200, -120]);
      html += recentButton(track, i, x, 112, 104);
    });
  }

  let x = 34;
  shown.forEach((tile, i) => {
    const width = i ? narrow : mainWidth;
    paintCard(covers[i], x, top, width, height, !i);
    html += tileButton(tile, x, top, width, height);
    if (i) {
      const bottom = HEIGHT - top - height + 22;
      html += `<div class="vertical-title" style="left:${x + width / 2 - 12}px;bottom:${bottom}px">${escapeHtml(tile.title)}</div>`;
    } else {
      html += `
        <div class="day-title small" style="${box(x + 28, top + height - 230, 310)}">${escapeHtml(mixTitle(tile))}</div>
        <div class="day-text bright" style="${box(x + 29, top + height - 120, 290)}">${escapeHtml(tile.subtitle)}</div>
        ${allMixesButton(`left:${x + 28}px;top:${top + height - 70}px`)}
        ${playButton(x + width - 84, top + height - 86, 58)}`;
      if (shouldInvite()) html += inviteButton(`left:${x + 28}px;top:${top + 24}px;background:rgba(8,8,10,.78)`);
    }
    x += width + gap;
  });
  if (!shown.length) html += waitingText(36, 100);
  $('home').innerHTML = html;
}

const LAYOUTS = { dust: drawDust, water: drawWater, graphite: drawGraphite };

let turn = 0;

export async function drawHome() {
  view.outdated = false;
  const mine = ++turn;
  const isCurrent = () => mine === turn;
  chooseTiles();
  try {
    await chooseMainCover();
    if (isCurrent()) await LAYOUTS[state.style](isCurrent);
  } catch (error) {
    console.error('home', error);
  }
  if (isCurrent()) stage.takeSnapshot();
}

// The last frame of the lyrics must not stay under the page while its covers are loading.
export function clearHome() {
  $('home').innerHTML = '';
  drawBackdrop();
  view.outdated = true;
}

// A quiet background for lists.
export function drawBackdrop() {
  view.outdated = false;
  turn++;
  if (state.style === 'water') paintBackground(SEA, { light: [0.5, 0], glow: 0.35, time: 3.2, horizon: 0.2 });
  else if (state.style === 'graphite') paintBackground(GRAPHITE, { light: [0.2, 0.1], glow: 0.16, time: 0 });
  else {
    backdrop ??= blurCover(paintCover(4));
    paintBackground(NIGHT, { light: [0.2, 0.05], glow: 0.2, time: 3, image: backdrop });
  }
  stage.ctx.fillStyle = 'rgba(5,5,6,.42)';
  stage.ctx.fillRect(0, 0, WIDTH, HEIGHT);
  stage.takeSnapshot();
}

// New mixes keep coming while the page is open. It is redrawn only if one of them belongs here.
export function updateHome() {
  const keys = () => tiles.slice(0, 7).map((tile) => tile.key).join();
  const before = keys();
  chooseTiles();
  if (keys() !== before) view.outdated = true;
  else if ($('all-mixes')) $('all-mixes').textContent = allMixesLabel();
}
