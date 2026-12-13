// Theme choice, shared by the popup and the manager (same extension origin, so one localStorage).
// Applied synchronously at module load so the first paint is already in the right colours.
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'da-theme';
const system = matchMedia('(prefers-color-scheme: light)');

export const getTheme = (): Theme => {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
};
const apply = () => {
  const t = getTheme();
  document.documentElement.dataset.theme = t === 'auto' ? (system.matches ? 'light' : 'dark') : t;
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
