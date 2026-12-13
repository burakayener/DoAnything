import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installed, type Env } from './apps.ts';

const env = (o: Partial<Env>): Env => ({ home: '/h', platform: 'darwin', exists: () => false, onPath: () => undefined, ...o });

test('macOS lists only present apps', () => {
  const r = installed(env({ exists: (p) => p === '/Applications/Zen.app' || p === '/Applications/Firefox Nightly.app' }));
  assert.deepEqual(r.map((a) => a.app), ['zen', 'nightly']);
  assert.equal(r[0].bin, '/Applications/Zen.app/Contents/MacOS/zen');
  assert.equal(r[0].profileRoot, '/h/Library/Application Support/zen');
  assert.equal(r[1].profileRoot, '/h/Library/Application Support/Firefox');
});

test('linux uses PATH and dot dirs', () => {
  const r = installed(env({ platform: 'linux', onPath: (b) => (b === 'firefox' ? '/usr/bin/firefox' : undefined) }));
  assert.deepEqual(r.map((a) => [a.app, a.bin, a.profileRoot]), [['firefox', '/usr/bin/firefox', '/h/.mozilla/firefox']]);
});

test('nothing installed', () => assert.deepEqual(installed(env({})), []));
