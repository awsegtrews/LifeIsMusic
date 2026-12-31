// Navigation, search field and the small player at the bottom.
import { t } from '../i18n.js';
import { player } from '../player/player.js';
import { stage } from '../stage.js';
import { coverUrl, repairImages } from '../tracks.js';
import { $, clamp, escapeHtml } from '../util.js';
import { icons } from './icons.js';
import { view } from './router.js';

const SECTIONS = ['home', 'mixes', 'soundcloud', 'files', 'favorites', 'recent'];

export function drawHeader() {
  const active = view.page === 'home' ? 'home' : view.page === 'list' ? view.list?.section : '';
  const header = $('header');
  if (!header.firstChild) {
    header.innerHTML = `
      <nav class="sections"></nav>
      <div class="search">
        ${icons.search}
        <input id="search" type="text" autocomplete="off" spellcheck="false">
      </div>
      <button class="settings-button" data-action="settings">${icons.settings}</button>`;
  }
  header.querySelector('nav').innerHTML = SECTIONS.map(
    (section) =>
      `<button data-action="go" data-value="${section}" class="${section === active ? 'active' : ''}">${t('sections.' + section)}</button>`
  ).join('');
  const search = $('search');
  search.placeholder = t('search.placeholder');
  search.setAttribute('aria-label', t('search.label'));
  const settings = header.querySelector('.settings-button');
  settings.title = t('settings.title');
  settings.setAttribute('aria-label', t('settings.title'));
}

export const artistLine = (track) => {
  const artist = track.artist || t('unknownArtist');
  return track.source === 'soundcloud' ? `${artist}, SoundCloud` : artist;
};

export function drawMiniPlayer() {
  const { track } = player;
  const element = $('mini-player');
  if (!track) {
    element.innerHTML = '';
    return;
  }
  element.innerHTML = `
    <div class="mini" data-action="open-player">
      <img alt="" src="${coverUrl(track, 96)}" data-name="${escapeHtml(track.album || track.title)}">
      <div class="mini-song">
        <div class="title">${escapeHtml(track.title)}</div>
        <div class="subtitle">${escapeHtml(artistLine(track))}</div>
      </div>
      <div class="mini-lyrics" id="mini-lyrics"></div>
      <div class="mini-controls">
        <button data-action="toggle-play" aria-label="${t('player.playOrPause')}"></button>
        <button data-action="next" aria-label="${t('player.next')}">${icons.next}</button>
      </div>
    </div>`;
  repairImages(element);
  shownLine = null;
  updatePlayButtons();
}

export function updatePlayButtons() {
  for (const button of document.querySelectorAll('[data-action="toggle-play"]')) {
    button.innerHTML = player.paused ? icons.playLarge : icons.pause;
  }
}

// ---- the current line of the lyrics in the small player

let shownLine = null;
let shownWord = -1;

export const forgetMiniLyrics = () => (shownLine = null);

export function drawMiniLyrics(time) {
  const element = $('mini-lyrics');
  if (!element) return;
  const index = stage.wordIndexAt(time);
  const line = stage.words[Math.max(0, index)]?.line;
  if (!line) {
    if (shownLine !== 'none') element.textContent = '';
    shownLine = 'none';
    return;
  }
  if (line === shownLine && index === shownWord) return;
  if (line !== shownLine) {
    element.textContent = '';
    for (const word of stage.words.filter((other) => other.line === line)) {
      const { face } = word;
      const span = document.createElement('span');
      const size = Math.round(16 * clamp(face.level ?? 1, 0.85, 1.45));
      const family = face.family === 'NY' ? 'NY' : face.family ? `"${face.family}"` : 'SFW';
      span.textContent = word.text + ' ';
      span.style.cssText = `color:${word.color};font:${face.slant || ''} ${face.weight} ${size}px ${family}`;
      span.word = word;
      element.append(span);
    }
  }
  shownLine = line;
  shownWord = index;
  for (const span of element.children) span.style.opacity = span.word.time - 0.14 <= time ? 1 : 0.28;
}

export const markPlayingRow = () => {
  for (const row of $('list').querySelectorAll('.row')) {
    row.classList.toggle('playing', row.dataset.id === player.track?.id);
  }
};

