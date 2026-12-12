import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPattern as m, matchesAny } from './matchPattern.ts';

test('all_urls', () => {
  assert.ok(m('<all_urls>', 'https://a.com/x'));
  assert.ok(m('<all_urls>', 'file:///tmp/a.html'));
  assert.ok(!m('<all_urls>', 'chrome://extensions/'));
});
test('scheme', () => {
  assert.ok(m('*://a.com/*', 'http://a.com/'));
  assert.ok(m('*://a.com/*', 'https://a.com/x?y=1'));
  assert.ok(!m('*://a.com/*', 'ftp://a.com/'));
  assert.ok(!m('https://a.com/*', 'http://a.com/'));
});
test('host wildcards', () => {
  assert.ok(m('https://*.example.com/*', 'https://example.com/'));
  assert.ok(m('https://*.example.com/*', 'https://a.b.example.com/p'));
  assert.ok(!m('https://*.example.com/*', 'https://notexample.com/'));
  assert.ok(!m('https://example.com/*', 'https://www.example.com/'));
  assert.ok(m('https://*/*', 'https://anything.io/z'));
});
test('paths', () => {
  assert.ok(m('https://a.com/watch*', 'https://a.com/watch?v=1'));
  assert.ok(!m('https://a.com/watch*', 'https://a.com/other'));
  assert.ok(m('https://a.com/a/*/c', 'https://a.com/a/b/c'));
  assert.ok(m('https://a.com/a.b', 'https://a.com/a.b'));
  assert.ok(!m('https://a.com/a.b', 'https://a.com/axb'));
  assert.ok(m('https://a.com/*', 'https://a.com/x#frag'));
});
test('invalid pattern and url', () => {
  assert.ok(!m('nonsense', 'https://a.com/'));
  assert.ok(!m('https://a.com/*', 'not a url'));
  assert.ok(matchesAny(['https://b.com/*', 'https://a.com/*'], 'https://a.com/'));
});
