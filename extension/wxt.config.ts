import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { EXTENSION_PUBLIC_KEY } from '../shared/constants.ts';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'DoAnything',
    key: EXTENSION_PUBLIC_KEY,
    permissions: ['userScripts', 'nativeMessaging', 'tabs', 'storage', 'debugger', 'notifications', 'downloads', 'alarms', 'offscreen'],
    host_permissions: ['<all_urls>'],
  },
});
