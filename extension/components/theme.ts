// Theme choice, shared by the popup and the manager (same extension origin, so one localStorage).
// Applied synchronously at module load so the first paint is already in the right colours.
import logoDark from '~/assets/logo.svg?url';
import logoLight from '~/assets/logo-light.svg?url';

import { ICON_THEME_KEY } from '../lib/icon.ts';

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
export function setTheme(t: Theme) {
  if (t === 'auto') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, t);
  apply();
}

apply();
system.addEventListener('change', apply);
// Another open page (popup or manager) changed the choice.
addEventListener('storage', (e) => e.key === KEY && apply());
