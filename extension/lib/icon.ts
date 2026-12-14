// The toolbar icon follows the theme picked in the popup or manager: the pages save the theme they show, the background sets the icon.
export const ICON_THEME_KEY = 'iconTheme';
// The theme choice ('light' | 'dark', absent = follow the system), shared by the extension pages and the site (entrypoints/site-theme.content.ts).
export const THEME_KEY = 'theme';

export const showIcon = (theme: unknown) =>
  chrome.action.setIcon({ path: theme === 'light' ? { 16: '/icon-light-16.png', 32: '/icon-light-32.png' } : { 16: '/icon-16.png', 32: '/icon-32.png' } });
