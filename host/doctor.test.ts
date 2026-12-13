import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXTENSION_ID, FIREFOX_EXTENSION_ID } from '../shared/constants.ts';
import { doctor, type Deps } from './doctor.ts';

const zen = { app: 'zen', name: 'Zen', bin: '/z', profileRoot: '/h/zenroot', port: 9333 } as const;
const files: Record<string, string> = {
  '/h/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.doanything.host.json': JSON.stringify({ path: '/h/.doanything/bin/host', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }),
  '/h/Library/Application Support/Mozilla/NativeMessagingHosts/com.doanything.host.json': JSON.stringify({ path: '/h/.doanything/bin/host-gecko', allowed_extensions: [FIREFOX_EXTENSION_ID] }),
  '/h/.doanything/bin/host': 'exec "/bin/node" "/r/host/host.ts"\n',
  '/h/.doanything/bin/host-gecko': 'export DOANYTHING_BROWSER=gecko\nexec "/bin/node" "/r/host/host.ts"\n',
  '/h/zenprof/user.js': '// doanything:start\nuser_pref("xpinstall.signatures.required", false);\n// doanything:end\n',
};
const ok = { browser: 'x', version: '0.1.0', userScriptsAvailable: true };
const base = (o: Partial<Deps> = {}): Deps => ({
  home: '/h', platform: 'darwin', geckoApps: [zen], ports: { zen: 1 },
  exists: (p) => p in files || p === '/bin/node' || p.endsWith('Google/Chrome'),
  read: (p) => files[p],
  profile: () => '/h/zenprof',
  sock: async () => true, status: async () => ok, remote: async () => true,
  node: '22.18.0', daOnPath: true, repoVersion: '0.1.0', syncConfigured: true, ...o,
});

test('all green', async () => {
  const r = await doctor(base());
  assert.equal(r.ok, true);
  assert.ok(r.lines.every((l) => /^[✓i]/.test(l)), r.lines.join('\n'));
});

test('each failing check prints its fix', async () => {
  const r = await doctor(base({
    exists: (p) => p.endsWith('Google/Chrome'), read: () => undefined, profile: () => undefined,
    sock: async (b) => b === 'chrome', status: async (b) => (b === 'chrome' ? { ...ok, userScriptsAvailable: false } : undefined), remote: async () => false,
  }));
  const t = r.lines.join('\n');
  assert.equal(r.ok, false);
  assert.match(t, /chrome: native manifest FIX: \/\S+\/install\.sh/);
  assert.match(t, /chrome: userScripts granted FIX: turn on "Allow User Scripts"/);
  assert.match(t, /zen: user\.js block FIX: \/\S+\/install\.sh/);
  assert.match(t, /zen: remote control FIX: da start zen --restart/);
  assert.match(t, /zen: host connected FIX: da start zen/);
});

test('extension not connected when the host is up but status fails', async () => {
  const r = await doctor(base({ geckoApps: [zen], status: async (b) => (b === 'zen' ? undefined : ok) }));
  assert.match(r.lines.join('\n'), /zen: extension connected FIX/);
  assert.equal(r.ok, false);
});

test('uninstalled browsers are skipped and do not fail', async () => {
  const r = await doctor(base({ geckoApps: [], exists: () => false }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.lines.map((l) => l.slice(0, 1)), ['✓', '✓', '-', '-', 'i']);
});

test('setup checks: node, da, version, ids, unsigned pref, sync info', async () => {
  const bad = JSON.stringify({ path: '/h/.doanything/bin/host-gecko', allowed_extensions: ['other'] });
  const r = await doctor(base({
    node: '22.17.9', daOnPath: false, syncConfigured: false,
    status: async () => ({ ...ok, version: '0.0.1' }),
    read: (p) => (p.endsWith('Mozilla/NativeMessagingHosts/com.doanything.host.json') ? bad : p.endsWith('user.js') ? '// doanything:start\n// doanything:end' : files[p]),
  }));
  const t = r.lines.join('\n');
  assert.match(t, /node: v22\.17\.9.*FIX: install a newer Node/);
  assert.match(t, /da: on PATH FIX: \/\S+\/install\.sh/);
  assert.match(t, /zen: extension version 0\.0\.1 \(repo 0\.1\.0\) FIX: da start zen --install <xpi>/);
  assert.match(t, /zen: native manifest FIX/);
  assert.match(t, /zen: unsigned add-ons allowed FIX/);
  assert.match(t, /chrome: extension version .*FIX: \/\S+\/install\.sh, then reload/);
  assert.match(t, /i sync: not configured/);
  assert.equal((await doctor(base({ syncConfigured: false }))).ok, true);
  assert.match((await doctor(base({ status: async () => ({ ...ok, userScriptsAvailable: false }) }))).lines.join('\n'), /chrome: userScripts granted FIX: turn on "Allow User Scripts"/);
});

test('a launcher whose node is gone fails the manifest check', async () => {
  const r = await doctor(base({ exists: (p) => p in files || p.endsWith('Google/Chrome') }));
  const t = r.lines.join('\n');
  assert.match(t, /✗ chrome: native manifest FIX: \/\S+\/install\.sh/);
  assert.match(t, /✗ zen: native manifest/);
});
