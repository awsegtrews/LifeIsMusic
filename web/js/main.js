import { native } from './bridge.js';
import { on } from './events.js';
import { setLanguage, t } from './i18n.js';
import { library, loadLibrary } from './library.js';
import { levelFaces, loadFonts, registerFonts } from './lyrics/fonts.js';
import { STYLES } from './lyrics/geometry.js';
import { paintCover } from './lyrics/scenery.js';
import { findMix, loadMixes, mixes, watchMidnight } from './mixes.js';
import { addActions, listenForClicks } from './pages/actions.js';
import { fitWindow, placeVideo, watchFrameRate, windowY } from './pages/frame.js';
import {
  drawHeader, drawMiniLyrics, drawMiniPlayer, forgetMiniLyrics, markPlayingRow, updatePlayButtons,
} from './pages/header.js';
import { clearHome, drawBackdrop, drawHome, updateHome } from './pages/home.js';
import { emptyText, isFavorite, openList, updateHearts } from './pages/list.js';
import { showMessage } from './pages/message.js';
import { openMix, openMixes, startOver, updateMixes } from './pages/mixes.js';
import { drawNowPlaying, updateLyricStatus, updateProgress } from './pages/now-playing.js';
import { leavePlayer, showPage, view } from './pages/router.js';
import { chooseSearchTab, clearSearch, openRecording, repeatSearch, search } from './pages/search.js';
import {
  closeSettings, isSettingsOpen, markStyle, openSettings, paintPreview, placeSettings, refreshSettings,
  sampleLyrics, settingsActions,
} from './pages/settings.js';
import { openSoundCloud, submitProfile, updateConnectStatus } from './pages/soundcloud.js';
import { loadSpeechLanguages } from './player/listen.js';
import {
  advanceClock, chooseOtherVideo, onPlayerEvent, playTracks, player, seek, shiftLyrics, start, step,
  togglePlay, waitBeforePlaying,
} from './player/player.js';
import { youtube } from './player/video.js';
import { isConnected, refreshIfOld, restoreSoundCloud } from './soundcloud.js';
import { stage } from './stage.js';
import { loadState, saveState, state } from './state.js';
import { bestSource, compact } from './tracks.js';
import { $, createCanvas, sleep } from './util.js';

const OPENING_TIME = 0.75; // seconds the player takes to open

let opening = 1;
let drawnFrame = {};

// ---- sections

const addMusicButton = (label) =>
  `<button class="button${library.tracks.length ? ' quiet' : ''}" data-action="add-music">${label}</button>`;

const sections = {
  home: () => showPage('home'),
  mixes: openMixes,
  soundcloud: openSoundCloud,
  files: () =>
    openList({
      section: 'files',
      title: t('sections.files'),
      tracks: library.tracks,
      more: library.tracks.length
        ? emptyText(addMusicButton(t('list.addMore')))
        : emptyText(`${t('list.noFiles')}<br><br>${addMusicButton(t('list.addMusic'))}`),
    }),
  favorites: () =>
    openList({
      section: 'favorites',
      title: t('sections.favorites'),
      tracks: state.favorites.map(bestSource),
      more: state.favorites.length ? '' : emptyText(t('list.noFavorites')),
    }),
  recent: () =>
    openList({
      section: 'recent',
      title: t('sections.recent'),
      tracks: state.recent.map(bestSource),
      more: state.recent.length ? '' : emptyText(t('list.noRecent')),
    }),
};

const goTo = (section) => sections[section]();

async function play(tracks, index) {
  await playTracks(tracks, index);
  showPage('player');
}

function toggleFavorite(id) {
  if (isFavorite({ id })) state.favorites = state.favorites.filter((track) => track.id !== id);
  else {
    const known = [player.track, ...(view.list?.tracks || []), ...state.recent];
    const track = known.find((other) => other?.id === id);
    if (track) state.favorites.unshift(compact(track));
  }
  saveState();
  updateHearts(id);
  if (view.page === 'home') view.outdated = true;
}

function chooseStyle(style) {
  state.style = style;
  saveState();
  applyStyle();
  if (isSettingsOpen()) markStyle();
}

function applyStyle() {
  document.body.className = 'style-' + state.style;
  stage.setStyle(state.style);
  if (view.page === 'player') {
    opening = 1;
    stage.snapshot = null;
  }
  view.outdated = true;
  placeVideo();
}

addActions({
  ...settingsActions,
  go(section) {
    clearSearch();
    goTo(section);
  },
  style: chooseStyle,
  'open-mix': (key) => openMix(key, goTo),
  'play-mix': (key) => play(findMix(key).tracks, 0),
  'shuffle-mixes': startOver,
  'play-recent': (index) => play(state.recent, +index),
  'play-row': (index) => play(view.list.tracks, +index),
  'play-all': () => play(view.list.tracks, 0),
  favorite: toggleFavorite,
  'search-tab': chooseSearchTab,
  'open-recording': (index) => openRecording(+index),
  'connect-soundcloud': (_, button) => submitProfile(button),
  'toggle-play': togglePlay,
  next: () => step(1),
  previous: () => step(-1),
  'other-video': chooseOtherVideo,
  'open-player': () => showPage('player'),
  'close-player': leavePlayer,
});

listenForClicks((event) => {
  if (isSettingsOpen() && !event.target.closest('.panel')) closeSettings();
});

// ---- keyboard

function onSettingsKey(event) {
  if (event.key === 'Escape') closeSettings();
  else if (event.key.startsWith('Arrow') && event.target.dataset?.action === 'style') {
    event.preventDefault();
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const index = STYLES.indexOf(state.style) + (forward ? 1 : STYLES.length - 1);
    chooseStyle(STYLES[index % STYLES.length]);
    $('settings').querySelector('.styles [aria-checked="true"]').focus();
  }
}

function onSearchKey(event) {
  if (event.key === 'Enter') search(event.target.value);
  else if (event.key === 'Escape') {
    event.target.blur();
    clearSearch();
    search('');
  }
}

// Letters are told by their place on the keyboard, so they work in every layout.
const SHORTCUTS = {
  ArrowRight: () => seek(player.clock + 5),
  ArrowLeft: () => seek(player.clock - 5),
  KeyF: () => native('toggleFullScreen'),
  Digit1: () => chooseStyle(STYLES[0]),
  Digit2: () => chooseStyle(STYLES[1]),
  Digit3: () => chooseStyle(STYLES[2]),
  BracketLeft: () => moveLyrics(-0.1),
  BracketRight: () => moveLyrics(0.1),
  Escape() {
    if (view.page === 'list' && view.list?.back) goTo(view.list.back);
    else if (view.page === 'player') leavePlayer();
    else showPage('home');
  },
};

function moveLyrics(seconds) {
  if (!player.track) return;
  shiftLyrics(seconds);
  const shift = player.lyricShift;
  const key = !shift ? 'player.wordsUnmoved' : shift > 0 ? 'player.wordsEarlier' : 'player.wordsLater';
  showMessage({ text: t(key, { seconds: Math.abs(shift).toFixed(1) }) });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.target.matches('.profile-link')) submitProfile(event.target);
  else if (isSettingsOpen()) onSettingsKey(event);
  else if (event.target.id === 'search') onSearchKey(event);
  else if (event.target.matches('input') && event.key !== 'Escape') return;
  else if (event.metaKey || event.ctrlKey || event.altKey) return;
  else if (event.key === ' ') {
    if (document.activeElement?.matches('button:focus-visible')) return; // the button is pressed instead
    event.preventDefault();
    togglePlay();
  } else SHORTCUTS[event.code]?.();
});

let searchTimer;
document.addEventListener('input', (event) => {
  if (event.target.id !== 'search') return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search(event.target.value), 260);
});

// ---- window

// The window has no title bar of its own, its upper edge works like one.
document.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || windowY(event) >= 54 || event.target.closest('button, input, .panel')) return;
  native(event.detail === 2 ? 'zoomWindow' : 'dragWindow');
});

// Scrolling down on the home page opens all mixes.
let scrolled = 0;
let lastScroll = 0;
document.addEventListener(
  'wheel',
  (event) => {
    if (view.page !== 'home' || isSettingsOpen() || !mixes.daily) return;
    const now = performance.now();
    scrolled = now - lastScroll > 250 ? event.deltaY : scrolled + event.deltaY;
    lastScroll = now;
    if (scrolled > 60) {
      scrolled = -Infinity;
      openMixes();
    }
  },
  { passive: true }
);

// ---- events

on('page', ({ page, previous }) => {
  drawnFrame = {};
  if (page === 'player' && previous !== 'player') opening = 0;
  if (page === 'home' && previous === 'player') clearHome();
  drawHeader();
  placeVideo();
  if (isSettingsOpen()) placeSettings();
});
on('track', () => {
  drawNowPlaying();
  drawMiniPlayer();
  markPlayingRow();
  placeVideo();
  if (view.page === 'home') view.outdated = true;
  if (view.page === 'player') {
    opening = 1;
    stage.snapshot = null;
  }
});
on('video', () => {
  placeVideo();
  if (isSettingsOpen()) placeSettings();
  if (view.page === 'home') view.outdated = true;
});
on('playing', updatePlayButtons);
on('lyrics', forgetMiniLyrics);
on('lyric-status', updateLyricStatus);
on('message', showMessage);
on('speech', refreshSettings);
on('library', () => {
  if (view.page === 'home') view.outdated = true;
  if (view.list?.section === 'files') goTo('files');
  refreshSettings();
});
on('mixes', () => {
  if (view.page === 'home') updateHome();
  else updateMixes();
});
on('soundcloud', () => {
  drawHeader();
  refreshSettings();
  if (view.list?.section === 'soundcloud') openSoundCloud();
  if (view.page === 'home') view.outdated = true;
});
on('soundcloud-progress', updateConnectStatus);
on('taste', loadMixes);
on('language', () => {
  drawHeader();
  drawNowPlaying();
  drawMiniPlayer();
  const section = view.list?.section;
  if (view.page === 'home') view.outdated = true;
  else if (section === 'search') repeatSearch();
  else if (section) goTo(section);
});

// Called by Swift.
window.onNative = (event) => {
  switch (event.event) {
    case 'next':
      step(1);
      break;
    case 'previous':
      step(-1);
      break;
    case 'library':
      loadLibrary();
      break;
    case 'settings':
      openSettings();
      break;
    case 'find':
      if (view.page === 'player') leavePlayer();
      $('search').focus();
      $('search').select();
      break;
    default:
      onPlayerEvent(event);
  }
};

// ---- frames

function drawLyrics(time, seconds) {
  if (player.running) watchFrameRate(seconds);
  opening = Math.min(1, opening + seconds / OPENING_TIME);
  const { lines, style } = stage;
  const isSame = drawnFrame.time === time && drawnFrame.lines === lines && drawnFrame.style === style;
  if (opening < 1 || !isSame) {
    stage.draw(time, opening);
    drawnFrame = opening < 1 ? {} : { time, lines, style };
  }
  updateProgress();
}

let previousFrame = 0;
function onFrame(now) {
  const seconds = Math.min(0.1, (now - previousFrame) / 1000);
  previousFrame = now;
  const time = advanceClock(seconds);
  if (view.page === 'player') drawLyrics(time, seconds);
  else {
    if (view.outdated) {
      if (view.page === 'home') drawHome();
      else drawBackdrop();
    }
    if (player.track) drawMiniLyrics(time);
  }
  requestAnimationFrame(onFrame);
}

// Draws every font and effect once on a hidden canvas while nothing plays yet.
// Otherwise the first song would stutter each time something new appears.
async function warmUp() {
  const moments = new Map();
  const remember = (key, time) => moments.has(key) || moments.set(key, time);
  for (const word of stage.words) {
    remember('face' + JSON.stringify(word.face), word.time + 0.05);
    if (state.style === 'water') continue;
    remember('entrance' + word.entrance, word.time);
    if (word.effect) remember('effect' + word.effect, word.time + 1.05);
  }
  const hidden = createCanvas(stage.canvas.width, stage.canvas.height).getContext('2d');
  const pixel = createCanvas(1).getContext('2d', { willReadFrequently: true });
  const visible = stage.ctx;
  for (const time of moments.values()) {
    if (!player.paused) return;
    stage.ctx = hidden;
    try {
      stage.draw(time, 1);
      pixel.drawImage(hidden.canvas, 0, 0, 1, 1);
      pixel.getImageData(0, 0, 1, 1); // waits until the frame is really painted
    } finally {
      stage.ctx = visible;
    }
    await sleep(6);
  }
}

// ---- start

async function launch() {
  await loadState();
  mixes.country = await native('country');
  await setLanguage(state.language);
  native('setSpatial', { on: state.spatial });
  registerFonts();
  applyStyle();
  fitWindow();
  addEventListener('resize', fitWindow);
  await loadFonts();
  levelFaces();

  stage.setSong({ title: 'LifeIsMusic', artist: '', album: '', duration: 22 }, paintCover(4));
  drawHeader();
  showPage('home');
  previousFrame = performance.now();
  requestAnimationFrame(onFrame);
  await loadLibrary();

  const warm = (async () => {
    stage.setLines(sampleLyrics(), []);
    paintPreview(state.style);
    await warmUp();
  })();
  waitBeforePlaying(warm);
  await warm;

  await restoreSoundCloud();
  loadMixes();
  watchMidnight();
  if (isConnected()) refreshIfOld();
  youtube.hasKey = await native('hasYouTubeKey');
  await loadSpeechLanguages();

  // The last song waits in the small player.
  const [last] = state.recent;
  if (last && !player.track) {
    player.queue = state.recent.map(bestSource);
    player.position = 0;
    const [track] = player.queue;
    const exists = track.source !== 'file' || library.tracks.some((file) => file.id === track.id);
    if (exists) await start(track, 0, false);
  }
}

launch().catch((error) => {
  console.error(error);
  showMessage({ text: t('errors.start', { reason: error.message || error }), duration: 60000 });
});
