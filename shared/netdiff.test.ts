import test from 'node:test';
import assert from 'node:assert/strict';
import { diffCaptures, diffKey, formatDiff } from './netdiff.ts';

const s = (n: number, method: string, url: string, status: number | string = 200, type = 'XHR') => ({ n, method, url, status, type });

test('key ignores query order, values and duplicates', () => {
  assert.equal(diffKey(s(1, 'GET', 'https://a.com/p?b=2&a=1&a=3')), diffKey(s(2, 'GET', 'https://a.com/p?a=9&b=7')));
  assert.notEqual(diffKey(s(1, 'GET', 'https://a.com/p')), diffKey(s(1, 'POST', 'https://a.com/p')));
});

test('added, removed, changed', () => {
  const a = [s(1, 'GET', 'https://a.com/p?a=1&b=2'), s(2, 'GET', 'https://a.com/gone'), s(3, 'GET', 'https://a.com/same', 200)];
  const b = [s(1, 'GET', 'https://a.com/p?b=5&a=6', 500), s(2, 'POST', 'https://a.com/new'), s(3, 'GET', 'https://a.com/same', 200)];
  const d = diffCaptures(a, b);
  assert.deepEqual(d.added, ['POST https://a.com/new']);
  assert.deepEqual(d.removed, ['GET https://a.com/gone']);
  assert.deepEqual(d.changed, [{ key: 'GET https://a.com/p?a&b', from: '200 XHR', to: '500 XHR' }]);
  assert.match(formatDiff(d), /^\+ POST/);
  assert.equal(formatDiff({ added: [], removed: [], changed: [] }), 'no differences');
});
