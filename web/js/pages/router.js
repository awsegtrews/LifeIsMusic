// Three pages share one stage: "home", "list" and "player". The canvas behind them is redrawn
// when the page changes or when its content is out of date.
import { emit } from '../events.js';
import { $ } from '../util.js';

export const view = {
  page: 'home',
  list: null, // what the list page shows, see pages/list.js
  outdated: true, // the background has to be painted again
};

export function showPage(page) {
  const previous = view.page;
  view.page = page;
  $('home').classList.toggle('hidden', page !== 'home');
  $('list').classList.toggle('hidden', page !== 'list');
  $('player').classList.toggle('hidden', page !== 'player');
  $('header').classList.toggle('hidden', page === 'player');
  $('mini-player').classList.toggle('hidden', page === 'player');
  if (page !== 'player') {
    if (previous !== page || page === 'home') view.outdated = true;
    if (page !== 'list') view.list = null;
  }
  emit('page', { page, previous });
}

export const leavePlayer = () => showPage(view.list ? 'list' : 'home');
