// The page with all mixes, sorted into sections. Cards appear while the mixes are being collected.
import { t } from '../i18n.js';
import { WIDTHS, measureText } from '../lyrics/fonts.js';
import {
  allMixes, findMix, fullMixTitle, mixSections, mixTitle, mixes, shuffleMixes, songCount,
} from '../mixes.js';
import { coverUrl, deezerImage, repairImages } from '../tracks.js';
import { $, artistNames, escapeHtml, normalize } from '../util.js';
import { icons } from './icons.js';
import { openList } from './list.js';
import { showPage, view } from './router.js';

const SECTION_ORDER = ['you', 'genres', 'similar', 'now'];

let cards = new Map(); // mix key -> element
let usedCovers = new Map(); // cover -> key of the mix that shows it
let scrollTop = 0;

// ---- cards

// Breaks a title into lines and picks a letter width for each, so that every line fills the card.
function fittedTitle(text, { width, size, maxSize, cardWidth }) {
  const lines = [];
  for (const word of text.split(/\s+/)) {
    if (lines.at(-1)?.length < 3) lines[lines.length - 1] += ' ' + word;
    else lines.push(word);
  }
  while (lines.length > 3) {
    const last = lines.pop();
    lines[lines.length - 1] += ' ' + last;
  }
  return lines
    .map((line) => {
      const options = WIDTHS.map((letterWidth) => ({
        letterWidth,
        size: (width / measureText(line, `740 100px W${letterWidth}`)) * 100,
      }));
      const distance = (option) => Math.abs(option.size - size);
      const best = options.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      const share = (Math.min(maxSize, best.size * 0.985) / cardWidth) * 100;
      return `<span style="font:740 ${share.toFixed(2)}cqw/.98 W${best.letterWidth}">${escapeHtml(line)}</span>`;
    })
    .join('');
}

// As many whole names as fit into the line.
function fittingNames(names, width) {
  let text = '';
  for (const name of names) {
    const longer = text ? `${text}, ${name}` : name;
    if (measureText(longer, '14px SFW') <= width) text = longer;
    else return text || name;
  }
  return text;
}

// Covers do not repeat between the cards as long as there are others.
function coversFor(list, count) {
  const coverOf = (track) => track.cover || track.album || track.id;
  const takenByOther = (cover) => usedCovers.has(cover) && usedCovers.get(cover) !== list.key;
  const chosen = new Map();
  for (const allowTaken of [false, true]) {
    for (const track of list.tracks) {
      if (chosen.size >= count) break;
      const cover = coverOf(track);
      if (!chosen.has(cover) && (allowTaken || !takenByOther(cover))) chosen.set(cover, track);
    }
  }
  for (const cover of chosen.keys()) if (!usedCovers.has(cover)) usedCovers.set(cover, list.key);
  return [...chosen.values()];
}

function createCard(list) {
  const isMain = list.key === 'day';
  const title = mixTitle(list);
  const images = list.photo
    ? `<img alt="" loading="lazy" src="${deezerImage('artist', list.photo, 500)}">`
    : coversFor(list, isMain ? 5 : 3)
        .map(
          (track) =>
            `<img alt="" loading="lazy" data-name="${escapeHtml(track.album || track.title)}" src="${coverUrl(track, 320)}">`
        )
        .join('');

  const others = artistNames(list.tracks).filter(
    (name) => list.section !== 'similar' || normalize(name) !== normalize(list.name)
  );
  const subtitle =
    list.opens || isMain ? list.subtitle || songCount(list.tracks.length) : fittingNames(others, 178);
  const label = escapeHtml(fullMixTitle(list));
  const key = escapeHtml(list.key);

  const card = document.createElement('div');
  card.className = 'card' + (isMain ? ' main' : '');
  card.innerHTML = `
    <button class="card-open" data-action="open-mix" data-value="${key}" aria-label="${label}">
      <span class="card-images">${images}</span>
      <span class="card-title" aria-hidden="true">${fittedTitle(
        title,
        isMain
          ? { width: 344, size: 56, maxSize: 74, cardWidth: 376 }
          : { width: 154, size: 31, maxSize: 62, cardWidth: 180 }
      )}</span>
    </button>
    <button class="play card-play" data-action="play-mix" data-value="${key}" aria-label="${t('mixes.play', { title: label })}">${icons.play}</button>
    <div class="subtitle">${escapeHtml(subtitle)}</div>`;
  repairImages(card);
  return card;
}

// ---- page

const isOpen = () => view.page === 'list' && view.list?.section === 'mixes' && !view.list.tracks;

function headline() {
  if (!mixes.daily) return t(mixes.offline ? 'home.offline' : 'home.collecting');
  return t(mixes.collecting ? 'mixes.countSoFar' : 'mixes.countToday', { count: allMixes().length });
}

export function openMixes() {
  view.list = { section: 'mixes' };
  showPage('list');
  cards = new Map();
  usedCovers = new Map();
  $('list').innerHTML = `
    <div class="rows mixes" tabindex="-1">
      <div class="mixes-head">
        <h1>${t('sections.mixes')}</h1>
        <p id="mixes-count"></p>
        <button class="button quiet" data-action="shuffle-mixes">${t('mixes.shuffle')}</button>
      </div>
    </div>`;
  updateMixes();
  const rows = $('list').firstElementChild;
  rows.scrollTop = scrollTop;
  rows.onscroll = () => {
    if (isOpen()) scrollTop = rows.scrollTop;
  };
}

// Only changed cards are created again, so nothing jumps while new mixes arrive.
export function updateMixes() {
  if (!isOpen()) return;
  $('mixes-count').textContent = headline();
  const rows = $('list').firstElementChild;

  for (const { name, lists } of mixSections()) {
    let section = rows.querySelector(`[data-section="${name}"]`);
    if (!section) {
      section = document.createElement('section');
      section.dataset.section = name;
      section.innerHTML = `<h2>${t('mixes.sections.' + name)}</h2><div class="cards-grid"></div>`;
      const following = SECTION_ORDER.slice(SECTION_ORDER.indexOf(name) + 1)
        .map((other) => rows.querySelector(`[data-section="${other}"]`))
        .find(Boolean);
      rows.insertBefore(section, following || null);
    }
    const grid = section.lastElementChild;
    lists.forEach((list, i) => {
      const version = [list.key, list.tracks.length, list.tracks[0]?.id, list.photo].join('|');
      let card = cards.get(list.key);
      if (card?.version !== version) {
        const fresh = createCard(list);
        fresh.version = version;
        card?.replaceWith(fresh);
        cards.set(list.key, fresh);
        card = fresh;
      }
      if (grid.children[i] !== card) grid.insertBefore(card, grid.children[i] || null);
    });
  }
}

export function openMix(key, openSection) {
  const list = findMix(key);
  if (!list) return;
  if (list.opens) {
    openSection(list.opens);
    return;
  }
  const artists = artistNames(list.tracks).slice(0, 5).join(', ');
  openList({
    section: 'mixes',
    back: 'mixes',
    title: fullMixTitle(list),
    subtitle: `${songCount(list.tracks.length)}: ${artists}`,
    tracks: list.tracks,
  });
}

export function startOver() {
  scrollTop = 0;
  cards.clear();
  usedCovers.clear();
  $('list').querySelectorAll('section').forEach((section) => section.remove());
  shuffleMixes();
  updateMixes();
}
