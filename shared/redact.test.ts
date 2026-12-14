import test from 'node:test';
import assert from 'node:assert/strict';
import { redactHeaders, redactUrl } from './redact.ts';

test('redacts exact names case-insensitively and by substring', () => {
  const r = redactHeaders({
    Authorization: 'Bearer abc', COOKIE: 'a=b', 'Set-Cookie': 'x', 'X-Api-Key': 'k', 'X-Foo-Token': 'tttt', 'my-Secret-thing': 's',
    'X-Session-Id': '1', 'X-Authy': 'z', Accept: 'application/json', 'Content-Type': 'text/plain',
  });
  assert.equal(r.Authorization, '<redacted 10 chars>');
  assert.equal(r.COOKIE, '<redacted 3 chars>');
  for (const k of ['Set-Cookie', 'X-Api-Key', 'X-Foo-Token', 'my-Secret-thing', 'X-Session-Id', 'X-Authy']) assert.match(r[k]!, /^<redacted \d+ chars>$/, k);
  assert.equal(r.Accept, 'application/json');
  assert.equal(r['Content-Type'], 'text/plain');
});

test('raw disables redaction; undefined ok', () => {
  assert.equal(redactHeaders({ Authorization: 'x' }, true).Authorization, 'x');
  assert.deepEqual(redactHeaders(undefined), {});
});

test('sensitive header names added', () => {
  const r = redactHeaders({ 'Api-Key': 'a', ApiKey: 'b', 'X-Goog-Api-Key': 'c', 'Sec-WebSocket-Protocol': 'd', 'X-Signature': 'e', 'Keep-Alive': 'timeout=5', 'Access-Control-Allow-Credentials': 'true', 'Key-Id': 'pub' });
  for (const k of ['Api-Key', 'ApiKey', 'X-Goog-Api-Key', 'Sec-WebSocket-Protocol', 'X-Signature']) assert.match(r[k]!, /^<redacted/, k);
  assert.deepEqual([r['Keep-Alive'], r['Access-Control-Allow-Credentials'], r['Key-Id']], ['timeout=5', 'true', 'pub']);
});

test('redactUrl masks sensitive params only, never throws', () => {
  assert.equal(redactUrl('https://a.com/cb?code=abcdefghijkl&x=1&Access_Token=zz#id_token=q'), 'https://a.com/cb?code=<redacted 12 chars>&x=1&Access_Token=<redacted 2 chars>#id_token=<redacted 1 chars>');
  assert.equal(redactUrl('/rel?author=me&sig=ab'), '/rel?author=<redacted 2 chars>&sig=<redacted 2 chars>');
  assert.equal(redactUrl('https://a.com/x?token=t', true), 'https://a.com/x?token=t');
  for (const u of ['', 'not a url', '?%E0=1', 'http://[::1', 'a=b=c&token=']) redactUrl(u);
  assert.equal(redactUrl('?%74oken=abc'), '?%74oken=<redacted 3 chars>');
});
