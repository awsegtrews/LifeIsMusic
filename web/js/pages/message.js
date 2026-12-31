import { $ } from '../util.js';

let timer;

// A short text at the top of the window that goes away by itself.
export function showMessage({ text, duration = 3200 }) {
  const element = $('message');
  element.textContent = text;
  element.style.opacity = 1;
  clearTimeout(timer);
  timer = setTimeout(() => (element.style.opacity = 0), duration);
}
