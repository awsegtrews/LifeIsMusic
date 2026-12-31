// A track is { id, title, artist, album, length, format, source, cover, … }.
//   source   file         the user's own file
//            catalog      found in the Deezer catalogue, played from YouTube
//            soundcloud   from the user's likes. "match" is the same song in the catalogue
//            archive      FLAC recording from the Internet Archive
import { createCanvas, hashText, trackKey } from './util.js';
import { paintCover } from './lyrics/scenery.js';

const SAVED_FIELDS = [
  'id', 'title', 'artist', 'album', 'length', 'format', 'source', 'cover', 'url', 'artistId', 'match',
];

export const compact = (track) => Object.fromEntries(SAVED_FIELDS.map((key) => [key, track[key]]));

// Better sources for songs of the catalogue. Filled by library.js and soundcloud.js.
export const ownFiles = new Map(); // track key -> file
export const fullLikes = new Map(); // catalogue id or key with length -> SoundCloud track

export const lengthKey = (track, step = 0) => `${trackKey(track)}|${Math.round(track.length / 4) + step}`;

// The user's own file first, then the full version on SoundCloud, then the catalogue.
export function bestSource(track) {
  if (track.source !== 'catalog') return track;
  return (
    ownFiles.get(trackKey(track)) || fullLikes.get(track.id) || fullLikes.get(lengthKey(track)) || track
  );
}

// Songs without a cover get a painted one, always the same for the same name.
export const coverNumber = (name) => parseInt(hashText(String(name)).slice(0, 5), 36);

const painted = {};
export function paintedCoverUrl(name) {
  if (!painted[name]) {
    const canvas = createCanvas(320);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(paintCover(coverNumber(name)), 0, 0, 320, 320);
    painted[name] = canvas.toDataURL('image/jpeg', 0.85);
  }
  return painted[name];
}

const viaApp = (url) => '/image?url=' + encodeURIComponent(url);

export const deezerImage = (kind, hash, size) =>
  viaApp(`https://cdn-images.dzcdn.net/images/${kind}/${hash}/${size}x${size}-000000-85-0-0.jpg`);

export function coverUrl(track, size) {
  switch (track.source) {
    case 'file':
      return `/cover/${size}/${track.id}`;
    case 'archive':
      return paintedCoverUrl(track.album);
    case 'soundcloud': {
      if (!track.cover) return paintedCoverUrl(track.title);
      const variant = size < 200 ? 't120x120' : size <= 320 ? 't300x300' : 't500x500';
      return viaApp(track.cover.replace(/-large\./, `-${variant}.`));
    }
    default:
      return track.cover ? deezerImage('cover', track.cover, size) : '';
  }
}

// Replaces broken pictures with painted ones. The name is taken from data-name.
export function repairImages(element) {
  for (const image of element.querySelectorAll('img')) {
    image.onerror = () => {
      image.onerror = null;
      image.src = paintedCoverUrl(image.dataset.name || '');
    };
  }
}

// ---- covers as canvases, for the home page and the player

const canvases = new Map();

export const forgetCovers = () => canvases.clear();

async function loadCover(track, size) {
  const url = coverUrl(track, size);
  if (url) {
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const canvas = createCanvas(size);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size
      );
      return canvas;
    } catch {
      // No connection or no such picture.
    }
  }
  return paintCover(coverNumber(track.album || track.title || track.id));
}

export function coverCanvas(track, size) {
  const key = track.id + '@' + size;
  if (!canvases.has(key)) {
    canvases.set(key, loadCover(track, size));
    if (canvases.size > 18) canvases.delete(canvases.keys().next().value);
  }
  return canvases.get(key);
}
