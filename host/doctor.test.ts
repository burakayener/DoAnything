import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doctor, type Deps } from './doctor.ts';

const zen = { app: 'zen', name: 'Zen', bin: '/z', profileRoot: '/h/zenroot', port: 9333 } as const;
const files: Record<string, string> = {
  '/h/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.doanything.host.json': '{"path":"/h/.doanything/bin/host"}',
  '/h/Library/Application Support/Mozilla/NativeMessagingHosts/com.doanything.host.json': '{"path":"/h/.doanything/bin/host-gecko"}',
  '/h/zenprof/user.js': '// doanything:start\n// doanything:end\n',
};
const ok = { browser: 'x', version: '1', userScriptsAvailable: true };
const base = (o: Partial<Deps> = {}): Deps => ({
  home: '/h', platform: 'darwin', geckoApps: [zen], ports: { zen: 1 },
  exists: (p) => p in files || p === '/h/.doanything/bin/host' || p === '/h/.doanything/bin/host-gecko' || p.endsWith('Google/Chrome'),
  read: (p) => files[p],
  profile: () => '/h/zenprof',
  sock: async () => true, status: async () => ok, remote: async () => true, ...o,
});

test('all green', async () => {
  const r = await doctor(base());
  assert.equal(r.ok, true);
  assert.ok(r.lines.every((l) => l.startsWith('✓')), r.lines.join('\n'));
});

test('each failing check prints its fix', async () => {
  const r = await doctor(base({
    exists: (p) => p.endsWith('Google/Chrome'), read: () => undefined, profile: () => undefined,
    sock: async (b) => b === 'chrome', status: async (b) => (b === 'chrome' ? { ...ok, userScriptsAvailable: false } : undefined), remote: async () => false,
  }));
  const t = r.lines.join('\n');
  assert.equal(r.ok, false);
  assert.match(t, /chrome: native manifest FIX: \.\/install\.sh/);
  assert.match(t, /chrome: userScripts granted FIX: click "Grant permissions"/);
  assert.match(t, /zen: user\.js block FIX: \.\/install\.sh/);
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
  assert.deepEqual(r.lines.map((l) => l.slice(0, 1)), ['-', '-']);
});
