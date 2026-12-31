// A page with a list of songs: own files, likes, favourites, a mix or search results.
import { t } from '../i18n.js';
import { player } from '../player/player.js';
import { state } from '../state.js';
import { coverUrl, repairImages } from '../tracks.js';
import { $, escapeHtml, formatTime } from '../util.js';
import { icons } from './icons.js';
import { showPage, view } from './router.js';

const LOSSLESS = /FLAC|ALAC|WAV|AIFF/;

const formatLabel = (track) =>
  track.format || (track.source === 'soundcloud' ? 'SoundCloud' : t('list.online'));

export const isFavorite = (track) => state.favorites.some((other) => other.id === track.id);

export const heartButton = (track) => `
  <button class="heart" data-action="favorite" data-value="${escapeHtml(track.id)}"
    aria-pressed="${isFavorite(track)}" aria-label="${t('list.favorite')}">${icons.heart}</button>`;

const songRow = (track, index) => `
  <div class="row${player.track?.id === track.id ? ' playing' : ''}" data-id="${escapeHtml(track.id)}">
    <button class="row-main" data-action="play-row" data-value="${index}">
      <img alt="" loading="lazy" data-name="${escapeHtml(track.album || track.title)}"
        src="${coverUrl(track, track.source === 'file' ? 96 : 120)}">
      <span class="row-song">
        <div class="title">${escapeHtml(track.title)}</div>
        <div class="subtitle">${escapeHtml(track.artist || t('unknownArtist'))}</div>
      </span>
      <span class="subtitle">${escapeHtml(track.album)}</span>
      <span class="format${LOSSLESS.test(track.format) ? ' lossless' : ''}">${escapeHtml(formatLabel(track))}</span>
      <span class="length">${track.length ? formatTime(track.length) : ''}</span>
    </button>
    ${heartButton(track)}
  </div>`;

export const emptyText = (html) => `<div class="empty">${html}</div>`;

//   section   which entry of the navigation is active
//   compact   no large cover, used for search
//   back      section to return to
//   tabs, more   extra HTML above and below the songs
export function openList({ section, title, subtitle, tracks = [], compact, back, tabs = '', more = '', cover }) {
  view.list = { section, tracks, back };
  showPage('list');
  const image = cover || tracks[0];
  const height = compact ? (tabs ? 116 : 70) : 150;
  const text = subtitle || (tracks.length ? t('songs', { count: tracks.length }) : '');
  $('list').innerHTML = `
    <div class="list-head" style="height:${height}px">
      ${image && !compact ? `<img alt="" data-name="${escapeHtml(image.album || image.title)}" src="${coverUrl(image, 320)}">` : ''}
      <div class="list-title">
        ${back ? `<button class="back" data-action="go" data-value="${back}">${t('list.back')}</button>` : ''}
        <h1>${escapeHtml(title)}</h1>
        <p>${escapeHtml(text)}</p>
        ${tabs}
      </div>
      ${tracks.length ? `<button class="play" data-action="play-all" aria-label="${t('list.playAll')}">${icons.play}</button>` : ''}
    </div>
    <div class="rows" tabindex="-1" style="top:${76 + height + 16}px">${tracks.map(songRow).join('')}${more}</div>`;
  repairImages($('list'));
}

export const updateHearts = (id) => {
  for (const button of document.querySelectorAll(`[data-action="favorite"][data-value="${CSS.escape(id)}"]`)) {
    button.setAttribute('aria-pressed', isFavorite({ id }));
  }
};
