const cache = {};

export const rgb = (hex) => (cache[hex] ??= [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
export const linearRgb = (hex) => rgb(hex).map((v) => Math.pow(v / 255, 2.2));

export const mixColors = (a, b, t) => {
  const from = rgb(a);
  const to = rgb(b);
  return `rgb(${from.map((v, i) => (v + (to[i] - v) * t) | 0)})`;
};

export const CREAM = '#f7ecc6';
export const CORAL = '#f07f5a';
export const BLUE = '#6f8ff0';
export const AMBER = '#e6b64c';
export const SAGE = '#a9bfae';

export const ACCENTS = [CORAL, BLUE, AMBER, CORAL, AMBER, SAGE];
