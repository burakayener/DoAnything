import test from 'node:test';
import assert from 'node:assert/strict';
import { buildState, createPushMerger, diffRegs } from './registry.ts';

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

test('buildState: a gated script has one js entry, require after the gate and in the body scope', () => {
  const code = `// ==UserScript==\n// @name N\n// @include /^https:\\/\\/a\\.com\\//\n// ==/UserScript==\n(() => { globalThis.out = Lib + 1; })();`;
  // no semicolon after the require and a body starting with `(`: must not become a call
  const { regs } = buildState([{ id: 's', code, enabled: true, requires: ['const Lib = (() => 41)()'] }]);
  assert.deepEqual(regs[0]!.matches, ['*://*/*']);
  assert.equal(regs[0]!.js!.length, 1);
  const js = regs[0]!.js![0]!.code;
  assert.ok(js.indexOf('location.href') < js.indexOf('const Lib') && js.indexOf('const Lib') < js.indexOf('Lib + 1'));
  const run = (href: string) => {
    const g: any = { location: { href } };
    new Function('globalThis', 'console', 'location', `return ${js}`)(g, { error() {} }, g.location);
    return g.out;
  };
  assert.equal(run('https://a.com/x'), 42);
  assert.equal(run('https://b.com/'), undefined);
});

test('buildState: an ungated script also runs its @require in the body scope, with signal and no page globals', () => {
  const code = `// ==UserScript==\n// @match https://a.com/*\n// @world main\n// ==/UserScript==\nglobalThis.out = [Lib, typeof signal];`;
  const { regs } = buildState([{ id: 's', code, enabled: true, requires: ['const Lib = signal.aborted ? 0 : 41'] }]);
  assert.equal(regs[0]!.js!.length, 1);
  const g: any = {};
  new Function('globalThis', 'console', `return ${regs[0]!.js![0]!.code}`)(g, { error() {} });
  assert.deepEqual(g.out, [41, 'object']);
  assert.equal('Lib' in g, false);
  const two = `// ==UserScript==\n// @match https://a.com/*\n// @require https://x/a.js\n// @require lib/b.js\n// ==/UserScript==\n`;
  assert.deepEqual(buildState([{ id: 't', code: two, enabled: true, requires: ['A', 'B'] }]).infos[0]!.files, [{ name: 'lib/b.js', code: 'B' }]);
  assert.equal(buildState([{ id: 'u', code, enabled: true, requires: ['A'] }]).infos[0]!.files, undefined);
});

test('buildState: @exclude regex alone keeps the registration, the gate excludes', () => {
  const code = `// ==UserScript==\n// @name N\n// @match https://a.com/*\n// @include https://a.com/z*\n// @exclude /private/\n// ==/UserScript==\nglobalThis.out = 1;`;
  const plain = buildState([{ id: 's', code: code.replace('// @include https://a.com/z*\n', ''), enabled: true, requires: ['var L = 1;'] }]).regs[0]!;
  assert.deepEqual(plain.matches, ['https://a.com/*']);
  assert.equal(plain.js!.length, 1);
  const reg = buildState([{ id: 's', code: code.replace('// @match https://a.com/*\n// @include https://a.com/z*', '// @match https://a.com/*'), enabled: true }]).regs[0]!;
  assert.deepEqual(reg.matches, ['https://a.com/*']);
  const run = (href: string) => {
    const g: any = { location: { href } };
    new Function('globalThis', 'console', 'location', `return ${reg.js![0]!.code}`)(g, { error() {} }, g.location);
    return g.out;
  };
  assert.equal(run('https://a.com/x'), 1);
  assert.equal(run('https://a.com/private'), undefined);
});
