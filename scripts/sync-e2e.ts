#!/usr/bin/env node
// Sync end-to-end against a real server with two temp homes (A, B); never touches your real scripts.
// Config: DA_SYNC_URL + DA_SYNC_TOKEN, else ~/.doanything/sync.json. Ids are `e2e-<rand>*`; deleted at the end (tombstones stay).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDirIn } from '../shared/home.ts';

const da = path.resolve(import.meta.dirname, '../host/da.ts');
let url = process.env.DA_SYNC_URL;
let token = process.env.DA_SYNC_TOKEN;
if (!url || !token) {
  ({ url, token } = JSON.parse(fs.readFileSync(path.join(dataDirIn(os.homedir()), 'sync.json'), 'utf8')));
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'da-sync-e2e-'));
const homes = { A: path.join(tmp, 'A'), B: path.join(tmp, 'B') };
const id = `e2e-${crypto.randomBytes(3).toString('hex')}`;

const run = (h: 'A' | 'B', args: string[], input = '') => {
  const r = spawnSync('node', [da, ...args], { input, encoding: 'utf8', env: { ...process.env, DOANYTHING_HOME: homes[h] } });
  if (r.status !== 0) throw new Error(`da ${args.join(' ')} on ${h}: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};
const script = (v: string) => `// ==UserScript==\n// @name ${id}\n// @match https://example.invalid/*\n// ==/UserScript==\n// ${v}\n`;
const sync = (h: 'A' | 'B') => console.log(`  sync ${h}: ${run(h, ['sync'])}`);
const has = (h: 'A' | 'B', i: string) => run(h, ['ls']).split('\n').some((l) => l.split('\t')[0] === i);
const state = (h: 'A' | 'B', i: string) => run(h, ['ls']).split('\n').find((l) => l.split('\t')[0] === i)?.split('\t')[1];
const step = (s: string) => console.log(`- ${s}`);

try {
  run('A', ['sync', 'setup', url!], token + '\n');
  run('B', ['sync', 'setup', url!], token + '\n');

  step('create on A -> B');
  run('A', ['write', id, '-'], script('v1'));
  sync('A'); sync('B');
  assert.match(run('B', ['cat', id]), /v1/);

  step('edit on B -> A');
  run('B', ['write', id, '-'], script('v2-from-B'));
  sync('B'); sync('A');
  assert.match(run('A', ['cat', id]), /v2-from-B/);

  step('disable on A -> B');
  run('A', ['disable', id]);
  sync('A'); sync('B');
  assert.equal(state('B', id), 'disabled');

  step('concurrent edit: A then B');
  run('A', ['write', id, '-'], script('edit-A'));
  run('B', ['write', id, '-'], script('edit-B'));
  sync('A'); sync('B');
  assert.match(run('B', ['cat', id]), /edit-A/);
  const cid = `${id}-conflict`;
  assert.equal(state('B', cid), 'disabled');
  assert.match(run('B', ['cat', cid]), /edit-B/);
  sync('A');
  assert.match(run('A', ['cat', cid]), /edit-B/);

  step('delete on A -> B');
  run('A', ['rm', id]);
  sync('A'); sync('B');
  assert.equal(has('B', id), false);
  assert.equal(has('B', cid), true);
  console.log('OK');
} finally {
  // Cleanup even on failure: delete every e2e script from A, push tombstones.
  try {
    run('A', ['sync']);
    for (const l of run('A', ['ls']).split('\n')) if (l.startsWith(id)) run('A', ['rm', l.split('\t')[0]]);
    run('A', ['sync']);
    console.log('cleaned up');
  } catch (e) {
    console.error(`cleanup failed: ${(e as Error).message}`);
    process.exitCode = 1;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
