import path from 'node:path';
import { EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';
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
  node: string; // process.versions.node
  daOnPath: boolean;
  repoVersion: string; // extension/package.json
  syncConfigured: boolean;
}

export interface Report { lines: string[]; ok: boolean }

const grant = 'click "Grant permissions" in the DoAnything page';
const chromeGrant = 'turn on "Allow User Scripts" (chrome://extensions, DoAnything, Details)';
const atLeast = (v: string, min: number[]) => { const p = v.split('.').map(Number); for (let i = 0; i < 3; i++) if ((p[i] ?? 0) !== min[i]!) return (p[i] ?? 0) > min[i]!; return true; };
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
  const manifest = (dir: string, name: string, key: string, id: string) => {
    const t = d.read(path.join(dir, `${HOST_NAME}.json`));
    try { const m = JSON.parse(t!); return m.path === launcher(name) && d.exists(m.path) && (m[key] as string[]).includes(id); } catch { return false; }
  };
  const live = async (who: string, b: Browser, where: string) => {
    const up = await d.sock(b);
    row(who, up, 'host connected', where);
    if (!up) return;
    const s = await d.status(b);
    row(who, !!s, 'extension connected', where);
    if (!s) return;
    row(who, s.version === d.repoVersion, `extension version ${s.version}${s.version === d.repoVersion ? '' : ` (repo ${d.repoVersion})`}`, b === 'chrome' ? 'pnpm build, then reload the extension in chrome://extensions' : `da start ${who} --install <xpi>`);
    row(who, s.userScriptsAvailable, 'userScripts granted', b === 'chrome' ? chromeGrant : grant);
  };

  row('node', atLeast(d.node, [22, 18, 0]), `v${d.node} (need >= 22.18)`, 'install a newer Node (https://nodejs.org)');
  row('da', d.daOnPath, 'on PATH', './install.sh, or add the PATH line it prints to your shell profile');
  const chromeDirs = [path.join(mac, 'Google', 'Chrome'), path.join(d.home, '.config', 'google-chrome')].filter(d.exists);
  if (!chromeDirs.length) lines.push('- chrome: not installed, skipped');
  else {
    row('chrome', true, 'installed', '');
    row('chrome', chromeDirs.some((c) => manifest(path.join(c, 'NativeMessagingHosts'), 'host', 'allowed_origins', `chrome-extension://${EXTENSION_ID}/`)), 'native manifest', './install.sh');
    await live('chrome', 'chrome', 'open Chrome with the DoAnything extension enabled');
  }

  if (!d.geckoApps.length) lines.push('- zen, firefox: not installed, skipped');
  const nm = d.platform === 'darwin' ? path.join(mac, 'Mozilla', 'NativeMessagingHosts') : path.join(d.home, '.mozilla', 'native-messaging-hosts');
  for (const a of d.geckoApps) {
    row(a.app, true, 'installed', '');
    row(a.app, manifest(nm, 'host-gecko', 'allowed_extensions', FIREFOX_EXTENSION_ID), 'native manifest', './install.sh');
    const prof = d.profile(a.profileRoot);
    row(a.app, !!prof && !!d.read(path.join(prof, 'user.js'))?.includes('// doanything:start'), 'user.js block', './install.sh');
    if (a.app === 'zen') row(a.app, !!prof && !!d.read(path.join(prof, 'user.js'))?.includes('"xpinstall.signatures.required", false'), 'unsigned add-ons allowed', './install.sh --allow-unsigned');
    row(a.app, await d.remote(d.ports[a.app] ?? a.port), 'remote control', `da start ${a.app} --restart`);
    await live(a.app, sockOf(a.app), `da start ${a.app}`);
  }
  lines.push(`i sync: ${d.syncConfigured ? 'configured' : 'not configured (da sync setup <url>)'}`);
  return { lines, ok };
}
