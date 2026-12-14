// Theme choice, shared by the popup, the manager and the site: chrome.storage.local holds it,
// localStorage keeps a copy so the first paint is already in the right colours.
import logoDark from '~/assets/logo.svg?url';
import logoLight from '~/assets/logo-light.svg?url';

import { ICON_THEME_KEY, THEME_KEY } from '../lib/icon.ts';

export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'da-theme';
const system = matchMedia('(prefers-color-scheme: light)');

export const getTheme = (): Theme => {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
};
const apply = () => {
  const t = getTheme();
  const resolved = t === 'auto' ? (system.matches ? 'light' : 'dark') : t;
  document.documentElement.dataset.theme = resolved;
  void chrome.storage.local.set({ [ICON_THEME_KEY]: resolved });
  // The manager tab's favicon is the logo in this theme's colours (the popup has none).
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = resolved === 'light' ? logoLight : logoDark;
};
export const resolvedTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
const cache = (v: unknown) => (v === 'light' || v === 'dark' ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY));
export function setTheme(t: Theme) {
  cache(t);
  apply();
  void (t === 'auto' ? chrome.storage.local.remove(THEME_KEY) : chrome.storage.local.set({ [THEME_KEY]: t }));
}
const pull = (v: unknown) => {
  if ((v ?? null) === localStorage.getItem(KEY)) return;
  cache(v);
  apply();
};

apply();
system.addEventListener('change', apply);
// A choice saved before the site shared it lived only in localStorage: carry it over once.
void chrome.storage.local.get(THEME_KEY).then((r) => (r[THEME_KEY] ? pull(r[THEME_KEY]) : getTheme() !== 'auto' && setTheme(getTheme())));
// Another extension page or the site changed the choice.
chrome.storage.onChanged.addListener((c, area) => area === 'local' && THEME_KEY in c && pull(c[THEME_KEY].newValue));
