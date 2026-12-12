import test from 'node:test';
import assert from 'node:assert/strict';
import { buildState, capResult, createPushMerger, diffRegs } from './sync.ts';

const hdr = (m: string, extra = '') => `// ==UserScript==\n// @name N\n// @match ${m}\n${extra}// ==/UserScript==\nbody();`;

test('merger merges partials by id', () => {
  const add = createPushMerger();
  assert.equal(add({ scripts: [{ id: 'a', code: '1', enabled: true }], partial: true }), null);
  assert.equal(add({ scripts: [{ id: 'a', code: '2', enabled: true }], partial: true }), null);
  const all = add({ scripts: [{ id: 'b', code: '3', enabled: false }] })!;
  assert.deepEqual(all.map((s) => [s.id, s.code]), [['a', '2'], ['b', '3']]);
  assert.equal(add({ scripts: [] })!.length, 0);
});

test('buildState: enabled+valid only; errors reported', () => {
  const { regs, infos } = buildState([
    { id: 'ok', code: hdr('https://a.com/*', '// @world main\n'), enabled: true },
    { id: 'off', code: hdr('https://a.com/*'), enabled: false },
    { id: 'bad', code: 'nope', enabled: true },
  ]);
  assert.deepEqual(regs.map((r) => [r.id, r.world]), [['ok', 'MAIN']]);
  assert.equal(infos.length, 3);
  assert.ok(infos.find((i) => i.id === 'bad')!.error);
  assert.equal(infos.find((i) => i.id === 'off')!.name, 'N');
});

test('diffRegs', () => {
  const mk = (id: string, m: string) => buildState([{ id, code: hdr(m), enabled: true }]).regs[0]!;
  const a = mk('a', 'https://a.com/*');
  const b = mk('b', 'https://b.com/*');
  const c = mk('c', 'https://c.com/*');
  const d = diffRegs([a, mk('b', 'https://b2.com/*'), c], [a, b, mk('x', 'https://x.com/*')]);
  assert.deepEqual(d.add.map((r) => r.id), ['c']);
  assert.deepEqual(d.update.map((u) => u.next.id), ['b']);
  assert.deepEqual(d.remove.map((r) => r.id), ['x']);
  const same = diffRegs([a], [{ ...a, allFrames: undefined as never, excludeMatches: undefined as never }]);
  assert.equal(same.update.length + same.add.length + same.remove.length, 0);
  // removed regs must be usable by callers (tabsFor reads excludeMatches)
  const gone = diffRegs([], [{ ...a, allFrames: undefined as never, excludeMatches: undefined as never }]);
  assert.deepEqual(gone.remove[0]!.excludeMatches, []);
});

test('capResult', () => {
  assert.deepEqual(capResult({ a: 1 }), { a: 1 });
  assert.equal(capResult(undefined), null);
  const r = capResult('x'.repeat(50), 10) as string;
  assert.match(r, /truncated: result was 52 chars, cap 10/);
  assert.ok(r.startsWith('"xxxxxxxxx'));
});
