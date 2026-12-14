import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXTENSION_ID, FIREFOX_EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';
import { onPath } from '../gecko/apps.ts';

const script = path.join(import.meta.dirname, 'install.ts');
// Same pick as install.ts: the PATH node when it links to this one (stable across brew upgrades), else execPath.
const pathNode = onPath('node');
const nodeBin = pathNode && fs.realpathSync(pathNode) === fs.realpathSync(process.execPath) ? pathNode : process.execPath;
const run = (home: string, ...a: string[]) => {
  const r = spawnSync(process.execPath, [script, '--home', home, ...a], { encoding: 'utf8' });
  return r;
};

test('install, idempotent, uninstall', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  const chrome = path.join(home, 'Library/Application Support/Google/Chrome');
  fs.mkdirSync(chrome, { recursive: true });
  const udd = path.join(home, 'udd');
  fs.mkdirSync(path.join(home, '.codex'));
  const block = '<!-- doanything:start -->\n## DoAnything\nold\n<!-- doanything:end -->\n';
  fs.writeFileSync(path.join(home, '.codex/AGENTS.md'), `my rules\n\n${block}`);

  for (let i = 0; i < 2; i++) assert.equal(run(home, '--user-data-dir', udd).status, 0);

  const mode = (p: string) => fs.statSync(p).mode & 0o777;
  const launcher = path.join(home, '.doanything/bin/host');
  assert.equal(mode(launcher), 0o755);
  assert.match(fs.readFileSync(launcher, 'utf8'), new RegExp(`^#!/bin/sh\\nexport DOANYTHING_HOME="${path.join(home, '.doanything')}"\\nexec "${nodeBin}" ".*/host/host.ts"\\n$`));
  assert.equal(mode(path.join(home, '.doanything/scripts')), 0o700);
  for (const d of [chrome, udd]) {
    const m = JSON.parse(fs.readFileSync(path.join(d, 'NativeMessagingHosts', `${HOST_NAME}.json`), 'utf8'));
    assert.deepEqual(m.allowed_origins, [`chrome-extension://${EXTENSION_ID}/`]);
    assert.equal(m.path, launcher);
  }
  assert.ok(!fs.existsSync(path.join(home, 'Library/Application Support/Chromium')));
  assert.match(fs.readlinkSync(path.join(home, '.local/bin/da')), /host\/da\.ts$/);
  for (const d of ['.claude', '.agents']) assert.match(fs.readFileSync(path.join(home, d, 'skills/doanything/SKILL.md'), 'utf8'), /^---\nname: doanything\n/);
  // The old Codex block is gone, the user's rules stay.
  assert.equal(fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8'), 'my rules\n');

  fs.writeFileSync(path.join(home, '.doanything/scripts/a.user.js'), 'x');
  assert.equal(run(home, '--user-data-dir', udd, '--uninstall').status, 0);
  assert.ok(!fs.existsSync(launcher));
  assert.ok(!fs.existsSync(path.join(chrome, 'NativeMessagingHosts', `${HOST_NAME}.json`)));
  assert.ok(!fs.existsSync(path.join(home, '.local/bin/da')));
  assert.ok(!fs.existsSync(path.join(home, '.claude/skills/doanything')));
  assert.ok(!fs.existsSync(path.join(home, '.agents/skills/doanything')));
  assert.equal(fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8'), 'my rules\n');
  assert.ok(fs.existsSync(path.join(home, '.doanything/scripts/a.user.js')));
  fs.rmSync(home, { recursive: true, force: true });
});

test('refuses to overwrite a regular file at ~/.local/bin/da', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.local/bin/da'), 'mine');
  const r = run(home);
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(path.join(home, '.local/bin/da'), 'utf8'), 'mine');
  fs.rmSync(home, { recursive: true, force: true });
});

test('gecko: manifest, launcher, user.js, idempotent, uninstall', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  const mac = process.platform === 'darwin';
  const root = path.join(home, mac ? 'Library/Application Support/zen' : '.zen');
  const prof = path.join(root, 'abc.Default');
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(root, 'profiles.ini'), '[Profile0]\nName=d\nIsRelative=1\nPath=abc.Default\nDefault=1\n');
  fs.writeFileSync(path.join(prof, 'user.js'), 'user_pref("mine", 1);\n');
  const go = (...a: string[]) => spawnSync(process.execPath, [script, '--home', home, ...a], { encoding: 'utf8', env: { ...process.env, DOANYTHING_APPS: 'zen' } });
  const nm = path.join(home, mac ? 'Library/Application Support/Mozilla/NativeMessagingHosts' : '.mozilla/native-messaging-hosts', `${HOST_NAME}.json`);
  const gl = path.join(home, '.doanything/bin/host-gecko');
  const uj = path.join(prof, 'user.js');

  for (let i = 0; i < 2; i++) assert.equal(go().status, 0);
  const m = JSON.parse(fs.readFileSync(nm, 'utf8'));
  assert.deepEqual(m.allowed_extensions, [FIREFOX_EXTENSION_ID]);
  assert.equal(m.path, gl);
  assert.equal(m.allowed_origins, undefined);
  assert.equal(fs.statSync(gl).mode & 0o777, 0o755);
  assert.match(fs.readFileSync(gl, 'utf8'), /^#!\/bin\/sh\nexport DOANYTHING_HOME=".*"\nexport DOANYTHING_BROWSER=gecko\nexec /);
  assert.ok(!fs.readFileSync(path.join(home, '.doanything/bin/host'), 'utf8').includes('DOANYTHING_BROWSER'));
  let js = fs.readFileSync(uj, 'utf8');
  assert.match(js, /remote\.prefs\.recommended/);
  assert.ok(!js.includes('xpinstall'));
  assert.equal(js.split('doanything:start').length, 2);

  assert.equal(go('--allow-unsigned').status, 0);
  js = fs.readFileSync(uj, 'utf8');
  assert.match(js, /xpinstall\.signatures\.required", false/);
  assert.ok(js.startsWith('user_pref("mine", 1);\n'));

  const cmd = `"${nodeBin}" "${path.join(import.meta.dirname, 'da.ts')}" start zen`;
  const la = path.join(home, mac ? 'Applications/Zen (DoAnything).app' : '.local/share/applications/doanything-zen.desktop');
  assert.ok(fs.existsSync(la));
  if (!mac) assert.ok(fs.readFileSync(la, 'utf8').includes(`\nExec=${cmd}\n`));
  else {
    const src = spawnSync('osadecompile', [path.join(la, 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' }).stdout;
    assert.ok(src.includes(cmd.replace(/"/g, '\\"')), src);
    assert.match(src, /display alert "DoAnything" message msg/);
  }

  assert.equal(go('--uninstall').status, 0);
  assert.ok(!fs.existsSync(nm) && !fs.existsSync(gl) && !fs.existsSync(la));
  assert.equal(fs.readFileSync(uj, 'utf8'), 'user_pref("mine", 1);\n');
  fs.rmSync(home, { recursive: true, force: true });
});

test('gecko: no profile is skipped, no gecko app writes no manifest', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  const r = spawnSync(process.execPath, [script, '--home', home], { encoding: 'utf8', env: { ...process.env, DOANYTHING_APPS: 'zen' } });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /no default profile/);
  const none = fs.mkdtempSync('/tmp/dai-');
  spawnSync(process.execPath, [script, '--home', none], { encoding: 'utf8', env: { ...process.env, DOANYTHING_APPS: 'none' } });
  assert.ok(!fs.existsSync(path.join(none, '.doanything/bin/host-gecko')));
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(none, { recursive: true, force: true });
});

test('install removes an AGENTS.md that held only our old block', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  fs.mkdirSync(path.join(home, '.codex'));
  fs.writeFileSync(path.join(home, '.codex/AGENTS.md'), '<!-- doanything:start -->\nx\n<!-- doanything:end -->\n');
  assert.equal(run(home).status, 0);
  assert.ok(!fs.existsSync(path.join(home, '.codex/AGENTS.md')));
  fs.rmSync(home, { recursive: true, force: true });
});

test('with the Claude Code plugin installed, no second Claude skill copy', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  assert.equal(run(home).status, 0);
  assert.ok(fs.existsSync(path.join(home, '.claude/skills/doanything/SKILL.md')));
  fs.mkdirSync(path.join(home, '.claude/plugins'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'doanything@doanything': [] } }));
  assert.equal(run(home).status, 0);
  assert.ok(!fs.existsSync(path.join(home, '.claude/skills/doanything')));
  assert.ok(fs.existsSync(path.join(home, '.agents/skills/doanything/SKILL.md')));
  fs.rmSync(home, { recursive: true, force: true });
});

test('refuses a path that could break out of the launcher quoting', () => {
  const home = fs.mkdtempSync('/tmp/dai-');
  const r = run(path.join(home, 'a$(touch pwned)b'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to write/);
  assert.ok(!fs.existsSync(path.join(home, 'a$(touch pwned)b/.doanything/bin/host')));
  fs.rmSync(home, { recursive: true, force: true });
});
