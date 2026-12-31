import { archiveTracks, playableTracks, searchArchive, searchCatalog } from '../catalog.js';
import { t } from '../i18n.js';
import { library } from '../library.js';
import { isSoundCloudLink, trackByLink } from '../soundcloud.js';
import { paintedCoverUrl } from '../tracks.js';
import { $, escapeHtml, normalize, uniqueTracks } from '../util.js';
import { showMessage } from './message.js';
import { emptyText, openList } from './list.js';
import { showPage, view } from './router.js';

let query = '';
let losslessOnly = false;
let recordings = []; // what the archive found

const tabs = () => `
  <div class="tabs">
    <button data-action="search-tab" data-value="all" class="${losslessOnly ? '' : 'active'}">${t('search.allSongs')}</button>
    <button data-action="search-tab" data-value="flac" class="${losslessOnly ? 'active' : ''}">${t('search.flacOnly')}</button>
  </div>`;

const recordingRow = (item, index) => `
  <div class="row">
    <button class="row-main" data-action="open-recording" data-value="${index}">
      <img alt="" src="${paintedCoverUrl(item.title)}">
      <span class="row-song">
        <div class="title">${escapeHtml(item.title)}</div>
        <div class="subtitle">${escapeHtml(item.creator)}</div>
      </span>
      <span class="subtitle">${escapeHtml((item.date || '').slice(0, 10))}</span>
      <span class="format lossless">FLAC</span>
      <span></span>
    </button>
  </div>`;

async function searchLink(link) {
  const tracks = await trackByLink(link).catch(() => []);
  if (query !== link) return;
  openList({
    section: 'search',
    compact: true,
    title: t('search.byLink'),
    subtitle: 'SoundCloud',
    tracks,
    more: tracks.length ? '' : emptyText(t('search.linkNotFound')),
  });
}

export async function search(text) {
  query = text.trim();
  const mine = query;
  if (!mine) {
    if (view.list?.section === 'search') showPage('home');
    return;
  }
  if (isSoundCloudLink(mine)) {
    await searchLink(mine);
    return;
  }

  const key = normalize(mine);
  const files = library.tracks.filter((track) =>
    normalize(track.title + track.artist + track.album).includes(key)
  );
  const show = (tracks, more) => {
    if (query !== mine) return;
    const subtitle = t(losslessOnly ? 'search.inFlac' : 'search.inCatalog');
    openList({ section: 'search', compact: true, title: mine, subtitle, tabs: tabs(), tracks, more });
  };

  if (losslessOnly) {
    show(files, emptyText(t('search.searchingArchive')));
    try {
      recordings = await searchArchive(mine);
      const found =
        `<div class="group-title">${t('search.fromArchive')}</div>` + recordings.map(recordingRow).join('');
      const nothing = (files.length ? '' : t('search.noFlac') + ' ') + t('search.aboutArchive');
      show(files, recordings.length ? found : emptyText(nothing));
    } catch {
      show(files, emptyText(t('search.archiveOffline')));
    }
    return;
  }
  try {
    const tracks = uniqueTracks([...files, ...playableTracks(await searchCatalog(mine))]);
    show(tracks, tracks.length ? '' : emptyText(t('search.nothing')));
  } catch {
    show(files, emptyText(t('search.offline')));
  }
}

export const repeatSearch = () => search(query);

export function chooseSearchTab(tab) {
  losslessOnly = tab === 'flac';
  search(query);
}

export function clearSearch() {
  query = '';
  $('search').value = '';
}

export async function openRecording(index) {
  const item = recordings[index];
  showMessage({ text: t('search.openingRecording'), duration: 1500 });
  try {
    const tracks = await archiveTracks(item);
    if (!tracks.length) {
      showMessage({ text: t('search.recordingEmpty') });
      return;
    }
    const subtitle = [item.creator, t('songs', { count: tracks.length }), 'FLAC'].filter(Boolean).join(', ');
    openList({ section: 'search', title: item.title, subtitle, tracks });
  } catch {
    showMessage({ text: t('search.archiveOffline') });
  }
}
