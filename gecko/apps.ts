import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type App = 'zen' | 'firefox' | 'firefox-developer-edition' | 'nightly';
export interface AppInfo {
  name: string;
  mac: { app: string; bin: string; root: string }; // root is relative to HOME
  linux: { bin: string; root: string }; // root is relative to HOME
  port: number; // default BiDi port, one per app so they can run side by side
}

const FF_MAC_ROOT = 'Library/Application Support/Firefox';
const FF_LINUX_ROOT = '.mozilla/firefox';

export const APPS: Record<App, AppInfo> = {
  zen: {
    name: 'Zen',
    mac: { app: '/Applications/Zen.app', bin: 'Contents/MacOS/zen', root: 'Library/Application Support/zen' },
    linux: { bin: 'zen', root: '.zen' },
    port: 9333,
  },
  firefox: {
    name: 'Firefox',
    mac: { app: '/Applications/Firefox.app', bin: 'Contents/MacOS/firefox', root: FF_MAC_ROOT },
    linux: { bin: 'firefox', root: FF_LINUX_ROOT },
    port: 9334,
  },
  'firefox-developer-edition': {
    name: 'Firefox Developer Edition',
    mac: { app: '/Applications/Firefox Developer Edition.app', bin: 'Contents/MacOS/firefox', root: FF_MAC_ROOT },
    linux: { bin: 'firefox-developer-edition', root: FF_LINUX_ROOT },
    port: 9335,
  },
  nightly: {
    name: 'Firefox Nightly',
    mac: { app: '/Applications/Firefox Nightly.app', bin: 'Contents/MacOS/firefox', root: FF_MAC_ROOT },
    linux: { bin: 'firefox-nightly', root: FF_LINUX_ROOT },
    port: 9336,
  },
};

export interface Env {
  home: string;
  platform: NodeJS.Platform;
  exists: (p: string) => boolean;
  onPath: (bin: string) => string | undefined;
}

export const onPath = (bin: string) => (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, bin)).find((p) => fs.existsSync(p));

const defaultEnv = (): Env => ({ home: os.homedir(), platform: process.platform, exists: fs.existsSync, onPath });

export interface Found { app: App; name: string; bin: string; profileRoot: string; port: number }

// Apps present on this machine. Windows is not supported.
export function installed(env: Env = defaultEnv()): Found[] {
  const out: Found[] = [];
  for (const [app, a] of Object.entries(APPS) as [App, AppInfo][]) {
    const mac = env.platform === 'darwin';
    const bin = mac ? (env.exists(a.mac.app) ? path.join(a.mac.app, a.mac.bin) : undefined) : env.onPath(a.linux.bin);
    if (bin) out.push({ app, name: a.name, bin, profileRoot: path.join(env.home, mac ? a.mac.root : a.linux.root), port: a.port });
  }
  return out;
}
