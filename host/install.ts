#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';
import { APPS, installed, onPath, type App } from '../gecko/apps.ts';
import { defaultProfile, removeUserJs, userPrefs, writeUserJs } from '../gecko/profile.ts';
import { errMsg } from '../shared/error.ts';
import { dataDirIn } from '../shared/home.ts';
import { chromeDataDirs, geckoManifestDir, launcherPath } from './store.ts';

const repo = path.resolve(import.meta.dirname, '..');
// The PATH node when it is a link to this one (Homebrew's /opt/homebrew/bin/node): it survives `brew upgrade node`,
// unlike execPath's versioned Cellar path. Shims (asdf, volta) resolve elsewhere and need their env, so they are skipped.
const pathNode = onPath('node');
const nodeBin = pathNode && fs.realpathSync(pathNode) === fs.realpathSync(process.execPath) ? pathNode : process.execPath;
const daTs = path.join(repo, 'host', 'da.ts');
const skillSrc = path.join(repo, 'skills', 'doanything', 'SKILL.md');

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

const dataDir = dataDirIn(home);
// These land inside a double-quoted shell/.desktop/AppleScript string, so refuse anything that could break out of it.
for (const [what, v] of [['node', nodeBin], ['da.ts', daTs], ['data dir', dataDir]] as const)
  if (/["$`\\\n\r]/.test(v)) { console.error(`install: the ${what} path contains one of " $ \` \\ or a newline; refusing to write it into a launcher: ${JSON.stringify(v)}`); process.exit(1); }
const launcher = launcherPath(home, 'host');
const daLink = path.join(home, '.local', 'bin', 'da');
const claudeSkill = path.join(home, '.claude', 'skills', 'doanything');
// ~/.agents/skills is read by Codex, Cursor and OpenCode.
const agentsSkill = path.join(home, '.agents', 'skills', 'doanything');
// Installed as the Claude Code plugin, the skill is already there; a second copy would show up twice.
const claudePlugin = () => {
  try { return 'doanything@doanything' in JSON.parse(fs.readFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8')).plugins; }
  catch { return false; }
};
// Older installs pointed Codex at the skill through a block in ~/.codex/AGENTS.md; the skill dir replaced it.
const agentsMd = path.join(home, '.codex', 'AGENTS.md');
const blockRe = /<!-- doanything:start -->[\s\S]*?<!-- doanything:end -->\n?/;
const nmDirs = [...chromeDataDirs(home).filter((d) => fs.existsSync(d)), ...(userDataDir ? [userDataDir] : [])].map((d) => path.join(d, 'NativeMessagingHosts'));
const geckoLauncher = launcherPath(home, 'host-gecko');
const geckoNm = geckoManifestDir(home, process.platform);
// DOANYTHING_APPS=zen,firefox fakes app detection (tests); otherwise real /Applications or PATH.
const fake = process.env.DOANYTHING_APPS?.split(',');
const isFake = (pick: (a: (typeof APPS)[App]) => string, v: string) => (Object.keys(APPS) as App[]).some((a) => fake!.includes(a) && pick(APPS[a]) === v);
const geckoApps = installed({
  home,
  platform: process.platform,
  exists: fake ? (p) => isFake((a) => a.mac.app, p) : fs.existsSync,
  onPath: fake
    ? (b) => (isFake((a) => a.linux.bin, b) ? b : undefined)
    : onPath,
});
const apps = path.join(home, 'Applications');
const desktops = path.join(home, '.local', 'share', 'applications');
const launcherApp = (a: { app: App; name: string }) =>
  process.platform === 'darwin' ? path.join(apps, `${a.name} (DoAnything).app`) : path.join(desktops, `doanything-${a.app}.desktop`);
const manifestPath = (d: string) => path.join(d, `${HOST_NAME}.json`);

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
  const cmd = `"${nodeBin}" "${daTs}" start ${a.app}`;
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

  fs.writeFileSync(launcher, `#!/bin/sh\n${homeOpt ? `export DOANYTHING_HOME="${dataDir}"\n` : ''}exec "${nodeBin}" "${path.join(repo, 'host', 'host.ts')}"\n`);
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

  const plugin = claudePlugin();
  if (plugin) fs.rmSync(claudeSkill, { recursive: true, force: true });
  for (const d of plugin ? [agentsSkill] : [claudeSkill, agentsSkill]) {
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(skillSrc, path.join(d, 'SKILL.md'));
    log(`skill: ${d}/SKILL.md`);
  }
  if (plugin) log('skill: Claude Code gets it from the doanything plugin');
  dropAgentsBlock();
}

function dropAgentsBlock() {
  if (!fs.existsSync(agentsMd)) return;
  const cur = fs.readFileSync(agentsMd, 'utf8');
  if (!blockRe.test(cur)) return;
  const rest = cur.replace(blockRe, '').trimEnd();
  // Only our block was there, so the file was ours too.
  if (rest) fs.writeFileSync(agentsMd, rest + '\n');
  else fs.rmSync(agentsMd);
}

function remove() {
  fs.rmSync(launcher, { force: true });
  fs.rmSync(geckoLauncher, { force: true });
  fs.rmSync(manifestPath(geckoNm), { force: true });
  // Every known app, not only the ones still installed: an app removed since install leaves its launcher and user.js.
  for (const [app, a] of Object.entries(APPS) as [App, (typeof APPS)[App]][]) {
    fs.rmSync(launcherApp({ app, name: a.name }), { recursive: true, force: true });
    const prof = defaultProfile(path.join(home, process.platform === 'darwin' ? a.mac.root : a.linux.root));
    if (prof) removeUserJs(prof);
  }
  for (const d of nmDirs) fs.rmSync(manifestPath(d), { force: true });
  const st = lstat(daLink);
  if (st?.isSymbolicLink() && fs.readlinkSync(daLink) === daTs) fs.unlinkSync(daLink);
  for (const d of [claudeSkill, agentsSkill]) fs.rmSync(d, { recursive: true, force: true });
  dropAgentsBlock();
  log(`uninstalled (scripts kept in ${path.join(dataDir, 'scripts')})`);
}

try {
  uninstall ? remove() : install();
} catch (e) {
  console.error(`install: ${errMsg(e)}`);
  process.exit(1);
}
