// Buttons say what they do with data-action="name" and data-value="…".
// One listener for the whole document finds the handler here.
const handlers = {};

export const addActions = (actions) => Object.assign(handlers, actions);

export function listenForClicks(onOutside) {
  document.addEventListener('click', (event) => {
    const element = event.target.closest('[data-action]');
    if (!element) {
      onOutside(event);
      return;
    }
    if (event.detail) element.blur?.(); // no focus ring after a mouse click
    handlers[element.dataset.action]?.(element.dataset.value, element);
  });
}
