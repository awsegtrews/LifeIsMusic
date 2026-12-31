// Fits the 1240 x 760 stage into the window and tells Swift where the video belongs.
import { native } from '../bridge.js';
import { HEIGHT, WATERLINE, WIDTH } from '../lyrics/geometry.js';
import { player } from '../player/player.js';
import { stage } from '../stage.js';
import { state } from '../state.js';
import { $, clamp } from '../util.js';
import { view } from './router.js';

const windowScale = () => Math.min(innerWidth / WIDTH, innerHeight / HEIGHT) || 1;

// Videos have to stay visible while they play. SoundCloud may play without its player on screen.
export function isVideoVisible() {
  if (!player.hasVideo) return false;
  return player.track?.source === 'catalog' || (player.track?.source === 'soundcloud' && view.page === 'player');
}

function videoRect(scale) {
  if (view.page === 'player') {
    if (player.track?.source === 'soundcloud') {
      const [x, y, size] = stage.coverRect;
      return [x, y, size, size];
    }
    return state.style === 'water' ? [48, WATERLINE - 221, 392, 221] : [48, 209, 392, 221];
  }
  const side = Math.ceil(200 / scale); // YouTube asks for at least 200 points
  if (view.page === 'home' && state.style === 'dust') return [44, 644 - side, side, side];
  if (view.page === 'home' && state.style === 'water') return [WIDTH - 120 - side, 62, side, side];
  return [WIDTH - 36 - side, 664 - side, side, side];
}

export function placeVideo() {
  const scale = windowScale();
  const left = (innerWidth - WIDTH * scale) / 2;
  const top = (innerHeight - HEIGHT * scale) / 2;
  const [x, y, width, height] = videoRect(scale);
  document.body.classList.toggle('with-video', isVideoVisible());
  document.body.classList.toggle('with-song', !!player.track);
  native('placeVideo', {
    x: left + x * scale,
    y: top + y * scale,
    width: width * scale,
    height: height * scale,
    hideSoundCloud: view.page !== 'player',
  });
}

// ---- resolution

let quality = 1;
let slowFrames = 0;

export function fitWindow() {
  const scale = windowScale();
  const left = (innerWidth - WIDTH * scale) / 2;
  const top = (innerHeight - HEIGHT * scale) / 2;
  $('stage').style.transform = `translate(${left}px, ${top}px) scale(${scale})`;

  const resolution = clamp(scale * devicePixelRatio, 1, 1.6 * quality);
  if (Math.abs(resolution - stage.scale) > 0.02 || stage.canvas.width !== Math.round(WIDTH * resolution)) {
    stage.resize(resolution);
    view.outdated = true;
  }
  placeVideo();
}

// Lowers the resolution when the Mac cannot keep 60 frames per second for a while.
export function watchFrameRate(seconds) {
  slowFrames = seconds > 0.0215 ? slowFrames + 1 : Math.max(0, slowFrames - 1.5);
  if (slowFrames > 70 && stage.scale > 1.01) {
    slowFrames = -60;
    quality *= 0.86;
    fitWindow();
  }
}

export const windowY = (event) => event.clientY / windowScale();
