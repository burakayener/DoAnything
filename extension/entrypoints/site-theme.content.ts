// The site and the extension show one theme: this carries the choice between the site's localStorage and chrome.storage.local.
import { SITE_URL } from '../../shared/constants.ts';
import { ICON_THEME_KEY, THEME_KEY } from '../lib/icon.ts';

const KEY = 'starlight-theme'; // site/src/components/ThemeToggle.astro

export default defineContentScript({
  matches: [`${SITE_URL}/*`],
  runAt: 'document_start',
  main() {
    const choice = () => {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : undefined;
    };
    const show = (v: unknown) => {
      if (v !== 'light' && v !== 'dark') v = undefined;
      if (v === choice()) return;
      if (v) localStorage.setItem(KEY, v as string);
      else localStorage.removeItem(KEY);
      // The site's toggle repaints on this event (it is otherwise only sent by other tabs).
      dispatchEvent(new StorageEvent('storage', { key: KEY }));
    };
    const save = () => {
      const v = choice();
      if (!v) return;
      void chrome.storage.local.set({ [THEME_KEY]: v, [ICON_THEME_KEY]: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark' });
    };
    // The extension's choice wins; with none yet, the site's becomes it.
    void chrome.storage.local.get(THEME_KEY).then((r) => (r[THEME_KEY] ? show(r[THEME_KEY]) : save()));
    chrome.storage.onChanged.addListener((c, area) => area === 'local' && THEME_KEY in c && show(c[THEME_KEY].newValue));
    addEventListener('da-theme', save); // the site's toggle was clicked
  },
});
