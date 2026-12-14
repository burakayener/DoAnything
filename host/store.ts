import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { dataDirIn, homeDir } from '../shared/home.ts';
import { APPS, type App } from '../gecko/apps.ts';
import { isLocalRequire, isValidId, parseHeader } from '../shared/userscript.ts';
import { REQUEST_TIMEOUT_MS } from '../shared/protocol.ts';
import type { ScriptFile, Versions } from '../shared/protocol.ts';

const EXT = '.user.js';
const OFF = '.disabled';

export const scriptsDir = () => path.join(homeDir(), 'scripts');
export const libDir = () => path.join(homeDir(), 'lib');
// The cap on a downloaded @require/@resource file and on a lib/ file.
export const MAX_FILE = 2 * 1024 * 1024;

// The real path of an existing `lib/...` file; refused when it, or a folder on the way, links out of the lib folder.
export function libFile(name: string): string {
  if (!isLocalRequire(name)) throw new Error(`not a lib/ path: ${name}`);
  const dir = fs.realpathSync(libDir());
  const f = fs.realpathSync(path.join(libDir(), name.slice('lib/'.length)));
  if (!f.startsWith(dir + path.sep)) throw new Error('it is outside the lib folder');
  if (!fs.statSync(f).isFile()) throw new Error('not a file'); // a FIFO would block the host on read
  return f;
}

// Only files that exist (the manager edits what a script loads, it never creates paths); replaced by rename, so a
// link swapped in between the check and the write is replaced, never written through.
export function writeLib(name: string, code: string): void {
  const f = libFile(name);
  if (Buffer.byteLength(code) > MAX_FILE) throw new Error(`over ${MAX_FILE} bytes`);
  const tmp = `${f}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, code, { mode: 0o600 });
    fs.renameSync(tmp, f);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
export const BROWSERS = ['chrome', 'zen', 'firefox'] as const;
export type Browser = (typeof BROWSERS)[number];
// What `./install.sh` writes and `da doctor` checks: the native host launchers and Firefox's manifest folder.
export const launcherPath = (home: string, name: 'host' | 'host-gecko') => path.join(dataDirIn(home), 'bin', name);
// The Chrome-family profile roots the host is registered in (install.ts) and checked in (doctor.ts).
export const chromeDataDirs = (home: string) => {
  const mac = path.join(home, 'Library', 'Application Support');
  return [path.join(mac, 'Google', 'Chrome'), path.join(mac, 'Google', 'ChromeForTesting'), path.join(mac, 'Chromium'), path.join(home, '.config', 'google-chrome'), path.join(home, '.config', 'chromium')];
};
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
  fs.mkdirSync(libDir(), { recursive: true, mode: 0o700 });
  fs.chmodSync(homeDir(), 0o700);
  fs.chmodSync(scriptsDir(), 0o700);
}

function checkId(id: string): void {
  if (!isValidId(id)) throw new Error(`invalid script id: ${id}`);
}
const file = (id: string) => path.join(scriptsDir(), id + EXT);

// ---- versions: opt-in, made only on request (`da version <id> new`). ----
// The script file stays the one that runs; .versions/<id>.json keeps every version's code, `active` names the one in the file.
// shortcut: versions are local, sync carries only the active code; sync them too if people version on two machines.
type VersionStore = { active: number; list: { n: number; note?: string; by?: string; at: string; code: string }[] };
const versionsFile = (id: string) => path.join(scriptsDir(), '.versions', id + '.json');
function readVersionStore(id: string): VersionStore | null {
  try {
    return JSON.parse(fs.readFileSync(versionsFile(id), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`unreadable versions of ${id}: ${(e as Error).message}`); // never overwrite it
  }
}
function writeVersionStore(id: string, v: VersionStore): void {
  fs.mkdirSync(path.dirname(versionsFile(id)), { recursive: true, mode: 0o700 });
  const tmp = versionsFile(id) + `.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
  fs.renameSync(tmp, versionsFile(id));
}
const meta = (v: VersionStore): Versions => ({ active: v.active, list: v.list.map(({ code: _, ...m }) => m) });

export function versions(id: string): Versions | null {
  checkId(id);
  const v = readVersionStore(id);
  return v && meta(v);
}

// The current code becomes version 1 the first time; `code` becomes the next version and runs. `by`: who made it (the agent's name).
export function newVersion(id: string, code: string, note?: string, by?: string): number {
  checkCode(code); // before the version record says n is active
  const cur = read(id).code;
  const v = readVersionStore(id) ?? { active: 1, list: [{ n: 1, at: new Date().toISOString(), code: cur }] };
  const n = Math.max(...v.list.map((x) => x.n)) + 1;
  v.list.push({ n, ...(note ? { note } : {}), ...(by ? { by } : {}), at: new Date().toISOString(), code });
  writeVersionStore(id, { ...v, active: n }); // first: write() then saves the code into version n
  write(id, code);
  return n;
}

export function useVersion(id: string, n: number): void {
  checkId(id);
  const v = readVersionStore(id);
  const target = v?.list.find((x) => x.n === n);
  if (!v || !target) throw new Error(`${id} has no version ${n}`);
  writeVersionStore(id, { ...v, active: n });
  write(id, target.code);
}

export function list(): ScriptFile[] {
  ensureDirs();
  const out: ScriptFile[] = [];
  for (const name of fs.readdirSync(scriptsDir())) {
    const enabled = name.endsWith(EXT);
    const base = enabled ? name.slice(0, -EXT.length) : name.endsWith(EXT + OFF) ? name.slice(0, -(EXT + OFF).length) : null;
    if (base === null || !isValidId(base)) continue;
    try {
      const code = fs.readFileSync(path.join(scriptsDir(), name), 'utf8');
      let v: VersionStore | null = null;
      try {
        v = readVersionStore(base);
      } catch {} // a broken versions file hides the picker; write() still refuses to touch it
      out.push({ id: base, code, enabled, ...(v ? { versions: meta(v) } : {}) });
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

function checkCode(code: string): void {
  if (Buffer.byteLength(code) > MAX_FILE) throw new Error(`script over ${MAX_FILE} bytes`);
  const h = parseHeader(code);
  if (!h.ok) throw new Error(`invalid script header: ${h.error}`);
}

// Keeps the current enabled state; new scripts start enabled unless `startOff` (written straight to the .disabled file, so it never runs).
export function write(id: string, code: string, startOff = false): void {
  checkId(id);
  checkCode(code);
  ensureDirs();
  // A versioned script's edits go to its active version, so switching away and back keeps them.
  const v = readVersionStore(id);
  const active = v?.list.find((x) => x.n === v.active);
  if (v && active && active.code !== code) writeVersionStore(id, { ...v, list: v.list.map((x) => (x === active ? { ...x, code } : x)) });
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
  fs.rmSync(versionsFile(id), { force: true });
}
