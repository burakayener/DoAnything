#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';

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
const manifestPath = (d: string) => path.join(d, `${HOST_NAME}.json`);

const block = `${START}
## DoAnything

When the user wants to change how a website looks or behaves in their browser (hide a popup, change a font, auto-click, remove elements), follow ${skillSrc} end to end.
${END}`;
const blockRe = new RegExp(`${START}[\\s\\S]*?${END}\\n?`);

const lstat = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false });
const log = (m: string) => console.log(m);

function install() {
  fs.mkdirSync(path.join(dataDir, 'scripts'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDir, 'bin'), { recursive: true, mode: 0o700 });
  for (const d of [dataDir, path.join(dataDir, 'scripts'), path.join(dataDir, 'bin')]) fs.chmodSync(d, 0o700);

  fs.writeFileSync(launcher, `#!/bin/sh\n${homeOpt ? `export DOANYTHING_HOME="${dataDir}"\n` : ''}exec "${process.execPath}" "${path.join(repo, 'host', 'host.ts')}"\n`);
  fs.chmodSync(launcher, 0o755);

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

  log(`\nNext: pnpm build, then in chrome://extensions enable Developer mode, "Load unpacked" ${path.join(repo, 'extension', '.output', 'chrome-mv3')}, and turn on "Allow User Scripts" on the extension's details page.`);
}

function remove() {
  fs.rmSync(launcher, { force: true });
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
