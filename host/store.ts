import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { dataDirIn, homeDir } from '../shared/home.ts';
import { APPS, type App } from '../gecko/apps.ts';
import { isValidId, parseHeader } from '../shared/userscript.ts';
import { REQUEST_TIMEOUT_MS } from '../shared/protocol.ts';
import type { ScriptFile } from '../shared/protocol.ts';

const EXT = '.user.js';
const OFF = '.disabled';

export const scriptsDir = () => path.join(homeDir(), 'scripts');
export const BROWSERS = ['chrome', 'zen', 'firefox'] as const;
export type Browser = (typeof BROWSERS)[number];
// What `./install.sh` writes and `da doctor` checks: the native host launchers and Firefox's manifest folder.
export const launcherPath = (home: string, name: 'host' | 'host-gecko') => path.join(dataDirIn(home), 'bin', name);
export const geckoManifestDir = (home: string, platform: NodeJS.Platform) =>
  platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts') : path.join(home, '.mozilla', 'native-messaging-hosts');
// Test-only override of how long a request may wait for the extension.
export const requestTimeoutMs = () => Number(process.env.DOANYTHING_TIMEOUT_MS) || REQUEST_TIMEOUT_MS;
export const sockPath = (b: Browser = 'chrome') => path.join(homeDir(), b === 'chrome' ? 'da.sock' : `da-${b}.sock`);

const parentComm = () => execFileSync('ps', ['-o', 'comm=', '-p', String(process.ppid)], { encoding: 'utf8' });
// A gecko host is started by its browser, so the parent process tells which app it is, and so its BiDi port
// (Firefox, Developer Edition and Nightly share the binary name, but on macOS the path names the .app).
export function hostApp(env = process.env, comm: () => string = parentComm): App | 'chrome' {
  if (env.DOANYTHING_BROWSER !== 'gecko') return 'chrome';
  try {
    const c = comm().trim();
    const base = path.basename(c).toLowerCase();
    if (base.startsWith('zen')) return 'zen'; // zen, or zen-bin from the Linux tarball
    const apps = Object.keys(APPS) as App[];
    // The macOS .app path first: every flavour's binary there is named firefox.
    return apps.find((a) => c.startsWith(`${APPS[a].mac.app}/`)) ?? apps.find((a) => base === APPS[a].linux.bin) ?? 'firefox';
  } catch {
    return 'firefox';
  }
}
// The socket per browser family: every Firefox flavour answers on the firefox socket.
export function hostBrowser(env = process.env, comm: () => string = parentComm): Browser {
  const a = hostApp(env, comm);
  return a === 'chrome' || a === 'zen' ? a : 'firefox';
}

export function ensureDirs(): void {
  fs.mkdirSync(scriptsDir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(homeDir(), 0o700);
  fs.chmodSync(scriptsDir(), 0o700);
}

function checkId(id: string): void {
  if (!isValidId(id)) throw new Error(`invalid script id: ${id}`);
}
const file = (id: string) => path.join(scriptsDir(), id + EXT);

export function list(): ScriptFile[] {
  ensureDirs();
  const out: ScriptFile[] = [];
  for (const name of fs.readdirSync(scriptsDir())) {
    const enabled = name.endsWith(EXT);
    const base = enabled ? name.slice(0, -EXT.length) : name.endsWith(EXT + OFF) ? name.slice(0, -(EXT + OFF).length) : null;
    if (base === null || !isValidId(base)) continue;
    try {
      out.push({ id: base, code: fs.readFileSync(path.join(scriptsDir(), name), 'utf8'), enabled });
    } catch {} // removed between readdir and read
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function read(id: string): ScriptFile {
  checkId(id);
  const s = list().find((x) => x.id === id);
  if (!s) throw new Error(`no such script: ${id}`);
  return s;
}

// Keeps the current enabled state; new scripts start enabled unless `startOff` (written straight to the .disabled file, so it never runs).
export function write(id: string, code: string, startOff = false): void {
  checkId(id);
  const h = parseHeader(code);
  if (!h.ok) throw new Error(`invalid script header: ${h.error}`);
  ensureDirs();
  const disabled = fs.existsSync(file(id) + OFF) || (startOff && !fs.existsSync(file(id)));
  const target = file(id) + (disabled ? OFF : '');
  const tmp = path.join(scriptsDir(), `.${id}.${process.pid}.tmp`); // dot-prefixed: never listed
  try {
    fs.writeFileSync(tmp, code, { mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

export function setEnabled(id: string, enabled: boolean): void {
  checkId(id);
  const [from, to] = enabled ? [file(id) + OFF, file(id)] : [file(id), file(id) + OFF];
  if (fs.existsSync(to)) {
    if (fs.existsSync(from)) fs.rmSync(from);
    return;
  }
  if (!fs.existsSync(from)) throw new Error(`no such script: ${id}`);
  fs.renameSync(from, to);
}

export function remove(id: string): void {
  checkId(id);
  fs.rmSync(file(id), { force: true });
  fs.rmSync(file(id) + OFF, { force: true });
}
