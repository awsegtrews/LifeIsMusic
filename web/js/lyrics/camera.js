// Camera and light depend on the song time only, so seeking always lands on the exact picture.
import { clamp, lerp, smoothstep } from '../util.js';
import { FOCUS_X, FOCUS_Y } from './geometry.js';
import { toLocal } from './layout.js';

// Last index for which test(index) is true, assuming the list is sorted. -1 if there is none.
export function lastWhere(length, test, first = 0) {
  let low = first;
  let high = length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (test(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

// Moves a vector smoothly along a list of keyframes. Each move begins "lead" seconds before its
// keyframe and lasts "duration" seconds. Moves may overlap.
export function glide(keys, time, valueOf, lead, duration) {
  const leadOf = (key) => lead ?? key.lead ?? 0.34;
  const durationOf = (key) => duration ?? key.duration ?? 0.62;
  const startOf = (i) => keys[i].time - leadOf(keys[i]);

  const current = lastWhere(keys.length, (i) => startOf(i) <= time);
  let first = current;
  for (let i = current; i > 0 && i > current - 12; i--) {
    if (time < startOf(i) + durationOf(keys[i])) first = i - 1;
  }

  let previous = valueOf(keys[first]);
  const result = [...previous];
  for (let i = first + 1; i <= current; i++) {
    const next = valueOf(keys[i]);
    const progress = smoothstep((time - startOf(i)) / durationOf(keys[i]));
    for (let n = 0; n < result.length; n++) result[n] += (next[n] - previous[n]) * progress;
    previous = next;
  }
  return result;
}

function sceneCamera(scene, time) {
  const [x, y, zoom] = glide(scene.targets, time, (key) => [key.x, key.y, Math.log(key.zoom)]);
  return { x, y, zoom: Math.exp(zoom), angle: 0 };
}

// The camera in the coordinates of the current scene and, while the old line is still visible,
// also in the coordinates of the previous one.
export function cameraAt(scenes, time) {
  const index = lastWhere(scenes.length, (i) => time >= scenes[i].start - scenes[i].lead);
  const scene = scenes[index];
  const target = sceneCamera(scene, time);
  if (!index) return { index, scene, progress: 1, camera: target, before: null };

  const { placement } = scene;
  const progress = clamp((time - scene.start + scene.lead) / (scene.lead + scene.settle));
  let camera = target;
  if (progress < 1) {
    const old = sceneCamera(scenes[index - 1], time);
    const [x, y] = toLocal(placement, old.x, old.y);
    const from = { x, y, zoom: old.zoom * placement.scale };
    const ratio = Math.log(target.zoom / from.zoom);
    const turn = smoothstep(progress);
    const zoom = from.zoom * Math.exp(ratio * turn);
    // Panning has to follow the zoom, otherwise the picture drifts sideways on long flights.
    const pan =
      Math.abs(ratio) < 0.02 ? turn : (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / target.zoom);
    camera = {
      x: lerp(from.x, target.x, pan),
      y: lerp(from.y, target.y, pan),
      zoom,
      angle: lerp(-placement.angle, 0, turn),
    };
  }

  const cos = Math.cos(placement.angle);
  const sin = Math.sin(placement.angle);
  const before = {
    x: placement.x + placement.scale * (camera.x * cos - camera.y * sin),
    y: placement.y + placement.scale * (camera.x * sin + camera.y * cos),
    zoom: camera.zoom / placement.scale,
    angle: camera.angle + placement.angle,
  };
  return { index, scene, progress, camera, before };
}

export function project(camera, x, y) {
  const dx = (x - camera.x) * camera.zoom;
  const dy = (y - camera.y) * camera.zoom;
  const cos = Math.cos(-camera.angle);
  const sin = Math.sin(-camera.angle);
  return [FOCUS_X + dx * cos - dy * sin, FOCUS_Y + dx * sin + dy * cos];
}
