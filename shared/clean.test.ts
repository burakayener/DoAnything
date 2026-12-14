import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean } from './clean.ts';

test('clean replaces terminal control bytes, keeps tab/newline and real unicode', () => {
  assert.equal(clean('a\x1b[31mb'), 'a\\x1b[31mb');
  assert.equal(clean('\x1b]52;c;AAAA\x07'), '\\x1b]52;c;AAAA\\x07');
  assert.equal(clean('x\x7fy\x9bz\x85'), 'x\\x7fy\\x9bz\\x85');
  assert.equal(clean('a\rb'), 'a\\x0db');
  assert.equal(clean('a\tb\nc é 😀 日本'), 'a\tb\nc é 😀 日本');
});

test('clean json mode stays valid JSON', () => {
  const j = JSON.stringify({ a: 'x\x7f\x9b\x1b' });
  assert.deepEqual(JSON.parse(clean(j, true)), { a: 'x\x7f\x9b\x1b' });
});
