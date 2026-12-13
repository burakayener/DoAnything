import test from 'node:test';
import assert from 'node:assert/strict';
import { redactHeaders } from './redact.ts';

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
