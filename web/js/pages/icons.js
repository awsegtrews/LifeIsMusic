const icon = (size, content, attributes = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" ${attributes}>${content}</svg>`;

const LINE = 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';

export const icons = {
  play: icon(24, '<path d="M7 4v16l13-8z"/>'),
  playLarge: icon(34, '<path d="M7 4v16l13-8z"/>'),
  pause: icon(34, '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>'),
  next: icon(24, '<path d="M3 5v14l9-7zM12 5v14l9-7z"/>'),
  previous: icon(24, '<path d="M21 5v14l-9-7zM12 5v14l-9-7z"/>'),
  settings: icon(
    19,
    '<path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="2.8"/><circle cx="9" cy="17" r="2.8"/>',
    'fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"'
  ),
  search: icon(
    16,
    '<circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l6 6"/>',
    'fill="none" stroke="currentColor" stroke-width="2.4"'
  ),
  collapse: icon(20, '<path d="M5 9l7 7 7-7"/>', LINE),
  close: icon(18, '<path d="M5 5l14 14M19 5L5 19"/>', LINE),
  heart: icon(
    19,
    '<path d="M12 20.5C5 15.8 2.8 12.4 2.8 9A4.9 4.9 0 0 1 12 6.6 4.9 4.9 0 0 1 21.2 9c0 3.4-2.2 6.8-9.2 11.5z"/>',
    'stroke-linejoin="round"'
  ),
};
