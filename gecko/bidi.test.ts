import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBidi, newSession, openSession, type Transport } from './bidi.ts';

const fake = () => {
  const sent: any[] = [];
  const t: Transport = { send: (s) => sent.push(JSON.parse(s)), close: () => {} };
  const reply = (o: object) => t.onmessage!(JSON.stringify(o));
  return { t, sent, reply };
};

test('matches replies by id, out of order; ids never reused', async () => {
  const { t, sent, reply } = fake();
  const b = createBidi(t);
  const a = b.send('a'), c = b.send('c');
  reply({ type: 'success', id: sent[1].id, result: 'C' });
  reply({ type: 'success', id: sent[0].id, result: 'A' });
  assert.deepEqual([await a, await c], ['A', 'C']);
  b.send('d', {}, 5).catch(() => {});
  assert.equal(new Set(sent.map((m) => m.id)).size, 3);
});

test('error reply throws "<error>: <message>"', async () => {
  const { t, sent, reply } = fake();
  const p = createBidi(t).send('x');
  reply({ type: 'error', id: sent[0].id, error: 'no such frame', message: 'gone' });
  await assert.rejects(p, { message: 'no such frame: gone' });
});

test('timeout', async () => {
  await assert.rejects(createBidi(fake().t).send('slow', {}, 10), { message: 'BiDi slow timed out' });
});

test('close rejects pending and later sends', async () => {
  const { t } = fake();
  const b = createBidi(t);
  const p = b.send('x');
  t.onclose!();
  await assert.rejects(p, { message: 'BiDi connection closed' });
  await assert.rejects(b.send('y'), { message: 'BiDi connection closed' });
});

test('events fan out and remover works', () => {
  const { t, reply } = fake();
  const b = createBidi(t);
  const a: string[] = [], c: string[] = [];
  const off = b.on((e) => a.push(e.method));
  b.on((e) => c.push(e.method));
  reply({ type: 'event', method: 'one', params: {} });
  off();
  reply({ type: 'event', method: 'two', params: {} });
  assert.deepEqual(a, ['one']);
  assert.deepEqual(c, ['one', 'two']);
});

test('session: max sessions maps to a friendly error; end is idempotent', async () => {
  const f = fake();
  const p = newSession(createBidi(f.t));
  f.reply({ type: 'error', id: f.sent[0].id, error: 'session not created', message: 'Maximum number of active sessions' });
  await assert.rejects(p, /another automation client \(Playwright, Selenium…\) controls this browser; close it first/);

  const g = fake();
  const q = newSession(createBidi(g.t));
  g.reply({ type: 'success', id: g.sent[0].id, result: {} });
  const s = await q;
  assert.equal(g.sent[0].params.capabilities.alwaysMatch.unhandledPromptBehavior.default, 'ignore');
  const e1 = s.end();
  g.reply({ type: 'success', id: g.sent[1].id, result: {} });
  await e1; await s.end();
  assert.equal(g.sent.length, 2);
});

test('refused maps to "<App> is not running with remote control"', async () => {
  await assert.rejects(openSession('ws://127.0.0.1:1/session', 'Zen'), { message: 'Zen is not running with remote control: run "da start"' });
});
