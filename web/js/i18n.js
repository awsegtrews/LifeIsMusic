import { native } from './bridge.js';
import en from '../locales/en.js';
import uk from '../locales/uk.js';

const LOCALES = { en, uk };
export const LANGUAGES = ['auto', 'en', 'uk'];

let current = 'en';
let plurals = new Intl.PluralRules('en');

const find = (locale, key) => key.split('.').reduce((node, part) => node?.[part], locale);

// t('search.nothing') or t('songs', { count: 3 }). Texts with a count have a form for every plural.
export function t(key, values = {}) {
  let text = find(LOCALES[current], key) ?? find(en, key) ?? key;
  if (text.other) text = text[plurals.select(values.count)] ?? text.other;
  if (typeof text !== 'string') return text;
  return text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');
}

// macOS picks the language for "auto" and switches the menus at the same time.
export async function setLanguage(choice) {
  current = await native('setLanguage', { language: choice });
  plurals = new Intl.PluralRules(current);
  document.documentElement.lang = current;
}

export const currentLanguage = () => current;

export function languageName(code) {
  try {
    return new Intl.DisplayNames([current], { type: 'language' }).of(code);
  } catch {
    return code;
  }
}
