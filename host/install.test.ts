import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EXTENSION_ID, HOST_NAME } from '../shared/constants.ts';

const script = path.join(import.meta.dirname, 'install.ts');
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
  fs.writeFileSync(path.join(home, '.codex/AGENTS.md'), 'my rules\n');

  for (let i = 0; i < 2; i++) assert.equal(run(home, '--user-data-dir', udd).status, 0);

  const mode = (p: string) => fs.statSync(p).mode & 0o777;
  const launcher = path.join(home, '.doanything/bin/host');
  assert.equal(mode(launcher), 0o755);
  assert.match(fs.readFileSync(launcher, 'utf8'), new RegExp(`^#!/bin/sh\\nexport DOANYTHING_HOME="${path.join(home, '.doanything')}"\\nexec "${process.execPath}" ".*/host/host.ts"\\n$`));
  assert.equal(mode(path.join(home, '.doanything/scripts')), 0o700);
  for (const d of [chrome, udd]) {
    const m = JSON.parse(fs.readFileSync(path.join(d, 'NativeMessagingHosts', `${HOST_NAME}.json`), 'utf8'));
    assert.deepEqual(m.allowed_origins, [`chrome-extension://${EXTENSION_ID}/`]);
    assert.equal(m.path, launcher);
  }
  assert.ok(!fs.existsSync(path.join(home, 'Library/Application Support/Chromium')));
  assert.match(fs.readlinkSync(path.join(home, '.local/bin/da')), /host\/da\.ts$/);
  assert.ok(fs.existsSync(path.join(home, '.claude/skills/doanything/SKILL.md')));
  const agents = fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8');
  assert.ok(agents.startsWith('my rules\n'));
  assert.equal(agents.split('doanything:start').length, 2);

  fs.writeFileSync(path.join(home, '.doanything/scripts/a.user.js'), 'x');
  assert.equal(run(home, '--user-data-dir', udd, '--uninstall').status, 0);
  assert.ok(!fs.existsSync(launcher));
  assert.ok(!fs.existsSync(path.join(chrome, 'NativeMessagingHosts', `${HOST_NAME}.json`)));
  assert.ok(!fs.existsSync(path.join(home, '.local/bin/da')));
  assert.ok(!fs.existsSync(path.join(home, '.claude/skills/doanything')));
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
