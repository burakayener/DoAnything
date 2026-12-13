#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';
import { APPS, installed, type App } from '../firefox/apps.ts';
import { defaultProfile, removeUserJs, userPrefs, writeUserJs } from '../firefox/profile.ts';

const repo = path.resolve(import.meta.dirname, '..');
const daTs = path.join(repo, 'host', 'da.ts');
const skillSrc = path.join(repo, 'agent', 'SKILL.md');
const START = '<!-- doanything:start -->';
const END = '<!-- doanything:end -->';

const argv = process.argv.slice(2);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`${name} needs a value`);
  return path.resolve(v);
};
const uninstall = argv.includes('--uninstall');
const allowUnsigned = argv.includes('--allow-unsigned');
const homeOpt = opt('--home');
const home = homeOpt ?? os.homedir();
const userDataDir = opt('--user-data-dir');

const dataDir = path.join(home, '.doanything');
const launcher = path.join(dataDir, 'bin', 'host');
const daLink = path.join(home, '.local', 'bin', 'da');
const skillDir = path.join(home, '.claude', 'skills', 'doanything');
const agentsMd = path.join(home, '.codex', 'AGENTS.md');
const mac = path.join(home, 'Library', 'Application Support');
const browserDirs = [
  path.join(mac, 'Google', 'Chrome'),
  path.join(mac, 'Google', 'ChromeForTesting'),
  path.join(mac, 'Chromium'),
  path.join(home, '.config', 'google-chrome'),
  path.join(home, '.config', 'chromium'),
];
const nmDirs = [...browserDirs.filter((d) => fs.existsSync(d)), ...(userDataDir ? [userDataDir] : [])].map((d) => path.join(d, 'NativeMessagingHosts'));
const geckoLauncher = path.join(dataDir, 'bin', 'host-gecko');
const geckoNm = process.platform === 'darwin' ? path.join(mac, 'Mozilla', 'NativeMessagingHosts') : path.join(home, '.mozilla', 'native-messaging-hosts');
// DOANYTHING_APPS=zen,firefox fakes app detection (tests); otherwise real /Applications or PATH.
const fake = process.env.DOANYTHING_APPS?.split(',');
const isFake = (pick: (a: (typeof APPS)[App]) => string, v: string) => (Object.keys(APPS) as App[]).some((a) => fake!.includes(a) && pick(APPS[a]) === v);
const geckoApps = installed({
  home,
  platform: process.platform,
  exists: fake ? (p) => isFake((a) => a.mac.app, p) : fs.existsSync,
  onPath: fake
    ? (b) => (isFake((a) => a.linux.bin, b) ? b : undefined)
    : (b) => (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, b)).find((p) => fs.existsSync(p)),
});
const apps = path.join(home, 'Applications');
const desktops = path.join(home, '.local', 'share', 'applications');
const launcherApp = (a: { app: App; name: string }) =>
  process.platform === 'darwin' ? path.join(apps, `${a.name} (DoAnything).app`) : path.join(desktops, `doanything-${a.app}.desktop`);
const manifestPath = (d: string) => path.join(d, `${HOST_NAME}.json`);

const block = `${START}
## DoAnything

When the user wants to change how a website looks or behaves in their browser (hide a popup, change a font, auto-click, remove elements), follow ${skillSrc} end to end.
${END}`;
const blockRe = new RegExp(`${START}[\\s\\S]*?${END}\\n?`);

const lstat = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false });
const log = (m: string) => console.log(m);

function installGecko() {
  const body = fs.readFileSync(launcher, 'utf8').replace('\nexec ', '\nexport DOANYTHING_BROWSER=gecko\nexec ');
  fs.writeFileSync(geckoLauncher, body);
  fs.chmodSync(geckoLauncher, 0o755);
  fs.mkdirSync(geckoNm, { recursive: true });
  const m = { name: HOST_NAME, description: 'DoAnything native host', path: geckoLauncher, type: 'stdio', allowed_extensions: [FIREFOX_EXTENSION_ID] };
  fs.writeFileSync(manifestPath(geckoNm), JSON.stringify(m, null, 2) + '\n');
  log(`native host manifest: ${manifestPath(geckoNm)}`);
  for (const a of geckoApps) {
    const prof = defaultProfile(a.profileRoot);
    if (!prof) { log(`${a.name}: no default profile under ${a.profileRoot}; skipped user.js`); continue; }
    writeUserJs(prof, userPrefs({ allowUnsigned: allowUnsigned && a.app === 'zen' }));
    log(`${a.name}: user.js in ${prof}`);
  }
  for (const a of geckoApps) makeLauncher(a);
}

// A click starts the app with remote control on (da start works whether it runs or not).
function makeLauncher(a: { app: App; name: string }) {
  const out = launcherApp(a);
  const cmd = `"${process.execPath}" "${daTs}" start ${a.app}`;
  if (process.platform !== 'darwin') {
    fs.mkdirSync(desktops, { recursive: true });
    fs.writeFileSync(out, `[Desktop Entry]\nType=Application\nName=${a.name} (DoAnything)\nExec=${cmd}\nTerminal=false\n`);
    return log(`launcher: ${out}`);
  }
  const q = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`;
  const script = `try\ndo shell script ${q(`${cmd} 2>&1`)}\non error msg\ndisplay alert "DoAnything" message msg\nend try`;
  fs.mkdirSync(apps, { recursive: true });
  fs.rmSync(out, { recursive: true, force: true });
  const r = spawnSync('osacompile', ['-e', script, '-o', out], { encoding: 'utf8' });
  log(r.status === 0 ? `launcher: ${out}` : `warning: osacompile failed, no launcher for ${a.name}: ${r.stderr.trim()}`);
}

function install() {
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDir, 'bin'), { recursive: true, mode: 0o700 });
  for (const d of [dataDir, path.join(dataDir, 'scripts'), path.join(dataDir, 'bin')]) fs.chmodSync(d, 0o700);

  fs.writeFileSync(launcher, `#!/bin/sh\n${homeOpt ? `export DOANYTHING_HOME="${dataDir}"\n` : ''}exec "${process.execPath}" "${path.join(repo, 'host', 'host.ts')}"\n`);
  fs.chmodSync(launcher, 0o755);
  if (geckoApps.length) installGecko();

  const manifest = {
    name: HOST_NAME,
    description: 'DoAnything native host',
    path: launcher,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  };
  for (const d of nmDirs) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(manifestPath(d), JSON.stringify(manifest, null, 2) + '\n');
    log(`native host manifest: ${manifestPath(d)}`);
  }
  if (!nmDirs.length) log('warning: no Chrome/Chromium user data dir found; pass --user-data-dir <dir>');

  fs.chmodSync(daTs, 0o755);
  const st = lstat(daLink);
  if (st && !st.isSymbolicLink()) throw new Error(`${daLink} exists and is not a symlink; refusing to overwrite`);
  fs.mkdirSync(path.dirname(daLink), { recursive: true });
  if (st) fs.unlinkSync(daLink);
  fs.symlinkSync(daTs, daLink);
  log(`da: ${daLink} -> ${daTs}`);
  if (!(process.env.PATH ?? '').split(path.delimiter).includes(path.dirname(daLink))) log(`warning: ${path.dirname(daLink)} is not on PATH; add it to your shell profile`);

  fs.mkdirSync(skillDir, { recursive: true });
  fs.copyFileSync(skillSrc, path.join(skillDir, 'SKILL.md'));
  log(`skill: ${skillDir}/SKILL.md`);

  const cur = fs.existsSync(agentsMd) ? fs.readFileSync(agentsMd, 'utf8') : '';
  const next = blockRe.test(cur) ? cur.replace(blockRe, () => block + '\n') : cur + (cur && !cur.endsWith('\n') ? '\n' : '') + (cur ? '\n' : '') + block + '\n';
  fs.mkdirSync(path.dirname(agentsMd), { recursive: true });
  fs.writeFileSync(agentsMd, next);
  log(`codex: ${agentsMd}`);
}

function remove() {
  fs.rmSync(launcher, { force: true });
  fs.rmSync(geckoLauncher, { force: true });
  fs.rmSync(manifestPath(geckoNm), { force: true });
  for (const a of geckoApps) {
    fs.rmSync(launcherApp(a), { recursive: true, force: true });
    const prof = defaultProfile(a.profileRoot);
    if (prof) removeUserJs(prof);
  }
  for (const d of nmDirs) fs.rmSync(manifestPath(d), { force: true });
  const st = lstat(daLink);
  if (st?.isSymbolicLink() && fs.readlinkSync(daLink) === daTs) fs.unlinkSync(daLink);
  fs.rmSync(skillDir, { recursive: true, force: true });
  if (fs.existsSync(agentsMd)) {
    const cur = fs.readFileSync(agentsMd, 'utf8');
    if (blockRe.test(cur)) {
      const rest = cur.replace(blockRe, '').trimEnd();
      fs.writeFileSync(agentsMd, rest && rest + '\n');
    }
  }
  log(`uninstalled (scripts kept in ${path.join(dataDir, 'scripts')})`);
}

try {
  uninstall ? remove() : install();
} catch (e) {
  console.error(`install: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
