import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHeader, isValidId, wrapScript, abortSnippet } from './userscript.ts';

const hdr = (...lines: string[]) => ['// ==UserScript==', ...lines, '// ==/UserScript==', 'body();'].join('\n');

test('defaults', () => {
  const r = parseHeader(hdr('// @name  X y', '// @match https://a.com/*'));
  assert.deepEqual(r, {
    ok: true,
    meta: { name: 'X y', description: '', matches: ['https://a.com/*'], excludeMatches: [], runAt: 'document_idle', world: 'USER_SCRIPT', allFrames: false },
  });
});

test('multiple @match, excludes, flags, both run-at spellings, CRLF', () => {
  for (const v of ['document-start', 'document_start']) {
    const code = hdr('// @name n', '// @match https://a.com/*', '// @match https://b.com/*', '// @exclude-match https://a.com/x/*',
      `// @run-at ${v}`, '// @world main', '// @all-frames', '// @description Hides the  banner').replaceAll('\n', '\r\n');
    const r = parseHeader(code);
    assert.ok(r.ok);
    assert.deepEqual(r.meta.matches, ['https://a.com/*', 'https://b.com/*']);
    assert.deepEqual(r.meta.excludeMatches, ['https://a.com/x/*']);
    assert.equal(r.meta.runAt, 'document_start');
    assert.equal(r.meta.world, 'MAIN');
    assert.equal(r.meta.allFrames, true);
    assert.equal(r.meta.name, 'n');
    assert.equal(r.meta.description, 'Hides the  banner');
  }
});

test('errors', () => {
  assert.equal(parseHeader('console.log(1)').ok, false);
  assert.match((parseHeader(hdr('// @name n')) as { error: string }).error, /@match/);
  assert.match((parseHeader(hdr('// @match a', '// @run-at never')) as { error: string }).error, /run-at/);
  assert.match((parseHeader(hdr('// @match a', '// @world iso')) as { error: string }).error, /world/);
});

test('isValidId', () => {
  for (const ok of ['a', 'yt-title', '0a']) assert.ok(isValidId(ok), ok);
  for (const bad of ['', '_x', '-x', 'A', 'a b', 'a.b', 'a/b', '../x', 'a'.repeat(65)]) assert.ok(!isValidId(bad), bad);
});

function run(g: object, code: string) {
  new Function('globalThis', 'console', `return ${code}`)(g, { error() {} });
}

test('wrapper runs, aborts previous copy, records errors', () => {
  const g: any = {};
  const signals: AbortSignal[] = [];
  g.capture = (s: AbortSignal) => signals.push(s);
  // `globalThis` is shadowed by the param, so body sees our fake global
  const code = wrapScript('s1', 'globalThis.capture(signal); // trailing comment');
  run(g, code);
  run(g, code);
  assert.equal(signals.length, 2);
  assert.equal(signals[0]!.aborted, true);
  assert.equal(signals[1]!.aborted, false);

  run(g, wrapScript('s1', 'throw new Error("boom")'));
  assert.equal(signals[1]!.aborted, true);
  assert.match(g.__da.errors.s1, /boom/);
  run(g, wrapScript('s1', 'globalThis.capture(signal)'));
  assert.equal(g.__da.errors.s1, undefined);

  run(g, abortSnippet('s1').replace(/^/, '(') + ')');
  assert.equal(signals[2]!.aborted, true);
});

test('id is embedded safely', () => {
  const g: any = {};
  run(g, wrapScript('a"]; globalThis.pwned=1; ["', ''));
  assert.equal(g.pwned, undefined);
  assert.ok(Object.keys(g.__da.ac)[0]!.includes('pwned'));
});

import { readSites, writeHeader, slugify } from './userscript.ts';
test('readSites and writeHeader', () => {
  const src = '// ==UserScript==\n// @name        A\n// @match       https://a.com/*\n// @run-at      document-start\n// ==/UserScript==\nbody();\n';
  assert.deepEqual(readSites(src), { matches: ['https://a.com/*'], excludes: [] });
  const out = writeHeader(src, { name: 'B', matches: ['*://*/*'], excludes: ['*://x.com/*'] });
  assert.equal(out, '// ==UserScript==\n// @name        B\n// @match       *://*/*\n// @exclude-match *://x.com/*\n// @run-at      document-start\n// ==/UserScript==\nbody();\n');
  assert.equal(parseHeader(out).ok, true);
  const none = writeHeader(src, { matches: [] });
  assert.deepEqual(readSites(none), { matches: [], excludes: [] });
  assert.deepEqual(readSites(writeHeader(none, { matches: ['*://b.com/*'] })), { matches: ['*://b.com/*'], excludes: [] });
  assert.equal(writeHeader('no header', { name: 'x' }), 'no header');
  const d = writeHeader(src, { description: 'Does a\nthing' });
  assert.match(d, /@name        A\n\/\/ @description Does a thing\n\/\/ @match/);
  assert.equal(writeHeader(d, { description: 'Other' }), d.replace('Does a thing', 'Other'));
  assert.equal(writeHeader(d, { description: '' }), src);
  assert.equal(readSites('no header'), null);
  const crlf = src.replace(/\n/g, '\r\n');
  assert.equal(writeHeader(crlf, { name: 'B' }), crlf.replace('@name        A', '@name        B'));
});
test('slugify', () => {
  assert.equal(slugify('Hide the cookie banner!'), 'hide-the-cookie-banner');
  assert.equal(slugify('Işık Çerez Şeridi'), 'isik-cerez-seridi');
  assert.ok(isValidId(slugify('  -- Weird__name -- ')));
});
