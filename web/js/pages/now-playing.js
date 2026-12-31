// Controls of the open player. The lyrics and the cover are drawn on the canvas.
import { t } from '../i18n.js';
import { player, seek } from '../player/player.js';
import { $, clamp, escapeHtml, formatTime } from '../util.js';
import { updatePlayButtons } from './header.js';
import { icons } from './icons.js';
import { heartButton } from './list.js';

function sourceName({ source, format }) {
  if (source === 'catalog') return 'YouTube';
  return source === 'soundcloud' ? 'SoundCloud' : format;
}

const statusLine = () => {
  const { track, lyricStatus } = player;
  return [sourceName(track), lyricStatus && t('lyrics.' + lyricStatus)].filter(Boolean).join(', ');
};

export function drawNowPlaying() {
  const { track } = player;
  if (!track) return;
  const isCatalog = track.source === 'catalog';
  const isLast = player.position >= player.queue.length - 1;
  const about = [track.artist || t('unknownArtist'), track.album].filter(Boolean).join(', ');
  $('player').innerHTML = `
    <button class="corner" data-action="settings" title="${t('settings.title')}" aria-label="${t('settings.title')}" style="right:76px">${icons.settings}</button>
    <button class="corner" data-action="close-player" aria-label="${t('player.collapse')}" style="right:26px">${icons.collapse}</button>
    <button id="cover" data-action="close-player" aria-label="${t('player.collapse')}" ${isCatalog ? 'hidden' : ''}></button>
    <div class="seek" id="seek" role="slider" aria-label="${t('player.position')}" aria-valuemin="0" aria-valuemax="${Math.round(player.length)}">
      <i id="progress"></i>
    </div>
    <div class="bar">
      <div class="bar-song">
        <b>${escapeHtml(track.title)}</b>
        <span class="dim">${escapeHtml(about)}</span>
      </div>
      <div class="controls">
        ${heartButton(track)}
        <button data-action="previous" aria-label="${t('player.previous')}">${icons.previous}</button>
        <button data-action="toggle-play" aria-label="${t('player.playOrPause')}"></button>
        <button data-action="next" aria-label="${t('player.next')}" class="${isLast ? 'disabled' : ''}">${icons.next}</button>
        <span class="heart-balance"></span>
      </div>
      <div class="bar-status">
        <span id="time"></span>
        <span class="dim">
          <span id="lyric-status">${escapeHtml(statusLine())}</span>
          ${isCatalog ? `<button class="link" data-action="other-video">${t('player.otherVideo')}</button>` : ''}
        </span>
      </div>
    </div>`;
  updatePlayButtons();
  $('seek').addEventListener('pointerdown', startSeeking);
}

function startSeeking(event) {
  const move = ({ clientX }) => {
    const { left, width } = $('seek').getBoundingClientRect();
    seek(clamp((clientX - left) / width) * player.length);
  };
  const stop = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', stop);
  };
  move(event);
  addEventListener('pointermove', move);
  addEventListener('pointerup', stop);
}

export function updateLyricStatus() {
  if (player.track && $('lyric-status')) $('lyric-status').textContent = statusLine();
}

export function updateProgress() {
  const progress = $('progress');
  if (!progress) return;
  progress.style.width = clamp(player.clock / (player.length || 1)) * 100 + '%';
  const text = `${formatTime(player.clock)} / ${formatTime(player.length)}`;
  const time = $('time');
  if (time.textContent === text) return;
  time.textContent = text;
  $('seek').setAttribute('aria-valuenow', Math.round(player.clock));
  $('seek').setAttribute('aria-valuetext', text);
}
