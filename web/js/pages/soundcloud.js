// The page of the user's SoundCloud and the form that connects it.
import { t } from '../i18n.js';
import { connect, isConnected, playableLikes, soundcloud } from '../soundcloud.js';
import { $, escapeHtml } from '../util.js';
import { openList } from './list.js';
import { showPage, view } from './router.js';

let problem = '';

const status = () => problem || soundcloud.progress;

// The same form is used on the home page, on the SoundCloud page and in the settings.
const formFields = () => `
  <div class="connect-fields">
    <input class="profile-link" type="text" placeholder="${t('soundcloud.placeholder')}"
      aria-label="${t('soundcloud.inputLabel')}" autocomplete="off" spellcheck="false">
    <button class="button" data-action="connect-soundcloud">${t('soundcloud.connect')}</button>
  </div>`;

export const connectForm = () => `
  <h2>${t('soundcloud.inviteTitle')}</h2>
  <p class="connect-status" data-default="${t('soundcloud.inviteText')}">${status() || t('soundcloud.inviteText')}</p>
  ${formFields()}`;

export const connectFields = formFields;

export function updateConnectStatus() {
  for (const element of document.querySelectorAll('.connect-status')) {
    element.textContent = status() || element.dataset.default;
    element.classList.toggle('problem', !!problem);
  }
  for (const button of document.querySelectorAll('[data-action="connect-soundcloud"]')) {
    button.disabled = !!soundcloud.progress;
  }
}

// Reads the link from the form the button or the field belongs to.
export async function submitProfile(element) {
  const input = element.closest('.connect-fields').querySelector('input');
  if (!input.value.trim()) {
    input.focus();
    return;
  }
  problem = '';
  try {
    await connect(input.value);
  } catch (error) {
    problem = error.message;
  }
  updateConnectStatus();
}

export function openSoundCloud() {
  if (isConnected()) {
    const { name, tracks } = soundcloud.profile;
    openList({
      section: 'soundcloud',
      title: t('mixes.soundcloud'),
      subtitle: `${name}, ${t('likes', { count: tracks.length })}`,
      tracks: playableLikes(),
    });
    return;
  }
  view.list = { section: 'soundcloud', tracks: [] };
  showPage('list');
  const steps = t('soundcloud.steps').map((step) => `<li>${step}</li>`).join('');
  $('list').innerHTML = `
    <div class="connect-page">
      <h1>${t('soundcloud.connectMine')}</h1>
      <p>${t('soundcloud.explanation')}</p>
      <ol>${steps}</ol>
      ${formFields()}
      <p class="connect-status" data-default="${escapeHtml(t('soundcloud.privacy'))}">${status() || t('soundcloud.privacy')}</p>
    </div>`;
  updateConnectStatus();
  $('list').querySelector('input').focus();
}
