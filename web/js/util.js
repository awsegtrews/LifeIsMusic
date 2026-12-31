// Small helpers shared by every module.

export const $ = (id) => document.getElementById(id);

export const createCanvas = (width, height = width) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

export const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const easeOut = (x) => 1 - Math.pow(1 - x, 4);
export const smoothstep = (x) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x * x * (x * (6 * x - 15) + 10);
};
// Goes a little past the target and comes back.
export const backOut = (x, overshoot = 0.8) => {
  const u = x - 1;
  return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The same seed always gives the same sequence, so a song looks the same every time.
export function seededRandom(seed) {
  let a = Math.imul(seed + 7, 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (random, list) => list[Math.floor(random() * list.length)];

export const shuffle = (list, random) =>
  list
    .map((item) => [random(), item])
    .sort((a, b) => a[0] - b[0])
    .map((pair) => pair[1]);

// Heavier items tend to come first.
export const weightedShuffle = (list, random, weight) =>
  list
    .map((item) => [-Math.log(random() + 1e-9) / weight(item), item])
    .sort((a, b) => a[0] - b[0])
    .map((pair) => pair[1]);

export function hashText(text) {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    b = (b * 31) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

export const formatTime = (seconds) => {
  const s = Math.max(0, seconds || 0);
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
};

// Key for comparing titles and artists: no case, accents, punctuation, "feat." or "remastered".
export const normalize = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\((feat|ft|with|remaster|from|prod)[^)]*\)|\[[^\]]*\]| - (remaster|\d{4} remaster|single|radio).*$/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');

export const trackKey = (track) => normalize(track.artist) + '|' + normalize(track.title);

// Title without "(feat. …)", "- Remastered 2011" and the like, good for a search.
export const plainTitle = (text) =>
  String(text || '')
    .replace(/\s*[([](feat|ft|with|prod|.*remaster|.*version|from)[^)\]]*[)\]]/gi, '')
    .replace(/ - .*(remaster|version|edit).*$/i, '')
    .trim();

export const uniqueTracks = (tracks) => {
  const seen = new Set();
  return tracks.filter((track) => {
    const key = trackKey(track);
    return !seen.has(key) && seen.add(key);
  });
};

export const artistNames = (tracks) => [...new Set(tracks.map((t) => t.artist).filter(Boolean))];

export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

export const localDate = (date = new Date()) => date.toLocaleDateString('sv');
