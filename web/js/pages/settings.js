import { native } from '../bridge.js';
import { emit } from '../events.js';
import { LANGUAGES, languageName, setLanguage, t } from '../i18n.js';
import { library } from '../library.js';
import { STYLES, WIDTH } from '../lyrics/geometry.js';
import { paintCover } from '../lyrics/scenery.js';
import { LyricStage } from '../lyrics/stage.js';
import { ear, speech } from '../player/listen.js';
import { recheckWords } from '../player/player.js';
import { youtube } from '../player/video.js';
import { connect, disconnect, soundcloud } from '../soundcloud.js';
import { saveState, state } from '../state.js';
import { $, createCanvas, escapeHtml } from '../util.js';
import { isVideoVisible } from './frame.js';
import { icons } from './icons.js';
import { showMessage } from './message.js';
import { view } from './router.js';
import { connectFields, updateConnectStatus } from './soundcloud.js';

const BEHIND = ['home', 'list', 'header', 'mini-player', 'player'];

export const isSettingsOpen = () => $('settings').classList.contains('open');

// ---- pictures of the lyric styles, painted by the real thing

const previews = {};

// A few lines that show off the effects, two seconds apart.
export function sampleLyrics() {
  let time = 1;
  return t('settings.sampleLyrics').map((text) => {
    const words = text.split(' ');
    const times = words.map((_, i) => +(time + i * 0.5).toFixed(2));
    const line = { start: time, words, raw: words, times, end: time + words.length * 0.5 + 1.2 };
    time = line.end;
    return line;
  });
}

function sampleMoment(stage) {
  if (stage.style === 'water') return stage.words.findLast((word) => word.line === stage.lines[1]).time + 0.5;
  const long = stage.scenes.filter((scene) => !scene.pause && scene.words.length > 2);
  const scene = long.find((s) => s.kind === 'stack' && s.words.length > 3) || long[0] || stage.scenes[0];
  return scene.words.at(-1).time + 0.5;
}

export function paintPreview(style) {
  if (previews[style]) return;
  const width = 528;
  const height = 324;
  const stage = new LyricStage(createCanvas(8));
  stage.style = style;
  stage.resize(1.5);
  stage.setSong({ title: 'LifeIsMusic', artist: '', album: '', duration: 22 }, paintCover(4));
  stage.setLines(sampleLyrics(), []);
  stage.draw(sampleMoment(stage), 1);

  const picture = createCanvas(width, height);
  const ctx = picture.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(width / WIDTH, width / WIDTH);
  ctx.drawImage(stage.canvas, 0, 0, WIDTH, (stage.canvas.height / stage.canvas.width) * WIDTH);
  previews[style] = picture;
}

const styleCard = (style) => `
  <button data-action="style" data-value="${style}" role="radio">
    <span class="style-preview"></span>
    <b>${t(`styles.${style}.name`)}</b>
    <small>${t(`styles.${style}.text`)}</small>
  </button>`;

export function markStyle() {
  for (const button of $('settings').querySelectorAll('[data-action="style"]')) {
    const selected = button.dataset.value === state.style;
    button.setAttribute('aria-checked', selected);
    button.tabIndex = selected ? 0 : -1;
  }
}

// ---- rows

const row = (title, text, controls, attributes = '') => `
  <div class="setting">
    <div><b>${title}</b><p ${attributes}>${text}</p></div>
    ${controls}
  </div>`;

const quietButton = (action, label, value = '') =>
  `<button class="button quiet" data-action="${action}" data-value="${value}">${label}</button>`;

const toggle = (name, label) =>
  `<button class="switch" data-action="toggle-setting" data-value="${name}" role="switch" aria-checked="${state[name]}" aria-label="${label}"></button>`;

const toggleRow = (name, text = t(`settings.${name}.text`)) =>
  row(t(`settings.${name}.title`), text, toggle(name, t(`settings.${name}.title`)));

function languageRow() {
  const label = (code) => (code === 'auto' ? t('settings.language.auto') : { en: 'English', uk: 'Українська' }[code]);
  const buttons = LANGUAGES.map(
    (code) =>
      `<button data-action="language" data-value="${code}" role="radio" aria-checked="${state.language === code}">${label(code)}</button>`
  ).join('');
  const title = t('settings.language.title');
  return row(
    title, t('settings.language.text'), `<div class="segments" role="radiogroup" aria-label="${title}">${buttons}</div>`
  );
}

function soundcloudRow() {
  const { profile, progress } = soundcloud;
  const about = profile
    ? t('settings.soundcloud.connected', {
        name: profile.name,
        likes: t('likes', { count: profile.tracks.length }),
        recognized: profile.tracks.filter((track) => track.match).length,
      })
    : t('settings.soundcloud.text');
  const controls = profile
    ? quietButton('refresh-soundcloud', t('settings.soundcloud.refresh')) +
      quietButton('disconnect-soundcloud', t('settings.soundcloud.disconnect'))
    : connectFields();
  const attributes = `class="connect-status" data-default="${escapeHtml(about)}"`;
  return row('SoundCloud', escapeHtml(progress || about), controls, attributes);
}

function checkWordsRow() {
  const warning = ear.problem === 'silence' ? t('settings.checkWords.blocked') + ' ' : '';
  return toggleRow('checkWords', warning + t('settings.checkWords.text'));
}

function learnLanguagesRow() {
  const installed = speech.languages.map(languageName).join(', ') || t('settings.learnLanguages.none');
  const text = speech.installing
    ? t('settings.learnLanguages.installing', { language: languageName(speech.installing) })
    : t('settings.learnLanguages.text', { languages: installed });
  return toggleRow('learnLanguages', escapeHtml(text));
}

function youtubeRow() {
  const { hasKey } = youtube;
  return row(
    t('settings.youtube.title'),
    t(hasKey ? 'settings.youtube.hasKey' : 'settings.youtube.text'),
    (hasKey ? '' : quietButton('youtube-help', t('settings.youtube.where'))) +
      quietButton('youtube-key', t(hasKey ? 'settings.youtube.change' : 'settings.youtube.enter'))
  );
}

function foldersRow() {
  const folders = library.folders.map((path) => {
    const name = escapeHtml(path.replace(/^\/Users\/[^/]+/, '~'));
    const label = t('settings.folders.remove');
    return `<span class="folder">${name}<button data-action="remove-folder" data-value="${escapeHtml(path)}" title="${label}" aria-label="${label}">${icons.close}</button></span>`;
  });
  return row(
    t('settings.folders.title'),
    folders.join('') || t('settings.folders.none'),
    quietButton('add-music', t('settings.folders.add'))
  );
}

// ---- panel

let focusBefore = null;

// The panel moves aside, so that it does not cover the video.
export function placeSettings() {
  const videoAtLeft = view.page === 'player' || (view.page === 'home' && state.style === 'dust');
  $('settings').classList.toggle('at-right', isVideoVisible() && videoAtLeft);
  $('settings').classList.toggle('at-left', isVideoVisible() && !videoAtLeft);
}

export function drawSettings() {
  const settings = $('settings');
  const scroll = settings.querySelector('.panel')?.scrollTop || 0;
  STYLES.forEach(paintPreview);
  placeSettings();
  settings.innerHTML = `
    <div class="panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div class="panel-head">
        <h2 id="settings-title">${t('settings.title')}</h2>
        <button data-action="close-settings" aria-label="${t('settings.close')}">${icons.close}</button>
      </div>
      <h3 id="styles-title">${t('settings.lyricStyle')}</h3>
      <div class="styles" role="radiogroup" aria-labelledby="styles-title">${STYLES.map(styleCard).join('')}</div>
      ${languageRow()}
      ${soundcloudRow()}
      ${toggleRow('spatial')}
      ${checkWordsRow()}
      ${learnLanguagesRow()}
      ${youtubeRow()}
      ${foldersRow()}
    </div>`;
  for (const button of settings.querySelectorAll('[data-action="style"]')) {
    button.firstElementChild.append(previews[button.dataset.value]);
  }
  markStyle();
  updateConnectStatus();
  settings.querySelector('.panel').scrollTop = scroll;
}

export function openSettings() {
  if (!isSettingsOpen()) focusBefore = document.activeElement;
  drawSettings();
  for (const id of BEHIND) $(id).inert = true;
  $('settings').classList.add('open');
  $('settings').querySelector('[aria-checked="true"]').focus({ focusVisible: false });
}

export function closeSettings() {
  $('settings').classList.remove('open');
  for (const id of BEHIND) $(id).inert = false;
  const button = $(view.page === 'player' ? 'player' : 'header').querySelector('[data-action="settings"]');
  const target = focusBefore?.isConnected && focusBefore !== document.body ? focusBefore : button;
  target?.focus({ focusVisible: false });
  focusBefore = null;
}

export const refreshSettings = () => {
  if (isSettingsOpen()) drawSettings();
};

// ---- actions

export const settingsActions = {
  settings: openSettings,
  'close-settings': closeSettings,

  async language(code) {
    state.language = code;
    saveState();
    await setLanguage(code);
    for (const style of STYLES) delete previews[style];
    emit('language');
    drawSettings();
    $('settings').querySelector(`[data-action="language"][data-value="${code}"]`).focus({ focusVisible: false });
  },

  'toggle-setting'(name, button) {
    state[name] = !state[name];
    saveState();
    button.setAttribute('aria-checked', state[name]);
    if (name === 'spatial') native('setSpatial', { on: state.spatial });
    if (name === 'checkWords' && state.checkWords) recheckWords();
  },

  'refresh-soundcloud': () =>
    connect(soundcloud.profile.handle).catch((error) => showMessage({ text: error.message, duration: 7000 })),
  'disconnect-soundcloud': disconnect,

  async 'youtube-key'() {
    youtube.hasKey = await native('askYouTubeKey');
    drawSettings();
  },
  'youtube-help': () => native('openKeyPage'),

  'add-music': () => native('addMusic'),
  'remove-folder': (path) => native('removeFolder', { path }),
};
