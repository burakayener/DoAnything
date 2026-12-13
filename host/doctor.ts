import path from 'node:path';
import { HOST_NAME } from '../shared/constants.ts';
import type { Found } from '../firefox/apps.ts';
import type { Browser } from './store.ts';

export interface Status { browser: string; version: string; userScriptsAvailable: boolean }
export interface Deps {
  home: string;
  platform: NodeJS.Platform;
  geckoApps: Found[];
  ports: Record<string, number>; // configured BiDi port per app
  exists: (p: string) => boolean;
  read: (p: string) => string | undefined;
  profile: (root: string) => string | undefined;
  sock: (b: Browser) => Promise<boolean>;
  status: (b: Browser) => Promise<Status | undefined>; // the extension's status op
  remote: (port: number) => Promise<boolean>;
}

export interface Report { lines: string[]; ok: boolean }

const grant = 'click "Grant permissions" in the DoAnything page (the extension opens it; or about:addons, DoAnything)';
const sockOf = (app: string): Browser => (app === 'zen' ? 'zen' : 'firefox');

export async function doctor(d: Deps): Promise<Report> {
  const lines: string[] = [];
  let ok = true;
  const row = (who: string, pass: boolean, what: string, fix: string) => {
    if (!pass) ok = false;
    lines.push(pass ? `✓ ${who}: ${what}` : `✗ ${who}: ${what} FIX: ${fix}`);
  };
  const mac = path.join(d.home, 'Library', 'Application Support');
  const launcher = (name: string) => path.join(d.home, '.doanything', 'bin', name);
  const manifest = (dir: string, name: string) => {
    const t = d.read(path.join(dir, `${HOST_NAME}.json`));
    try { return t !== undefined && d.exists(JSON.parse(t).path) && JSON.parse(t).path === launcher(name); } catch { return false; }
  };
  const live = async (who: string, b: Browser, where: string) => {
    const up = await d.sock(b);
    row(who, up, 'host connected', where);
    if (!up) return;
    const s = await d.status(b);
    row(who, !!s, 'extension connected', where);
    if (s) row(who, s.userScriptsAvailable, 'userScripts granted', grant);
  };

  const chromeDirs = [path.join(mac, 'Google', 'Chrome'), path.join(d.home, '.config', 'google-chrome')].filter(d.exists);
  if (!chromeDirs.length) lines.push('- chrome: not installed, skipped');
  else {
    row('chrome', true, 'installed', '');
    row('chrome', chromeDirs.some((c) => manifest(path.join(c, 'NativeMessagingHosts'), 'host')), 'native manifest', './install.sh');
    await live('chrome', 'chrome', 'open Chrome with the DoAnything extension enabled');
  }

  if (!d.geckoApps.length) lines.push('- zen, firefox: not installed, skipped');
  const nm = d.platform === 'darwin' ? path.join(mac, 'Mozilla', 'NativeMessagingHosts') : path.join(d.home, '.mozilla', 'native-messaging-hosts');
  for (const a of d.geckoApps) {
    row(a.app, true, 'installed', '');
    row(a.app, manifest(nm, 'host-gecko'), 'native manifest', './install.sh');
    const prof = d.profile(a.profileRoot);
    row(a.app, !!prof && !!d.read(path.join(prof, 'user.js'))?.includes('// doanything:start'), 'user.js block', './install.sh');
    row(a.app, await d.remote(d.ports[a.app] ?? a.port), 'remote control', `da start ${a.app} --restart`);
    await live(a.app, sockOf(a.app), `da start ${a.app}`);
  }
  return { lines, ok };
}
