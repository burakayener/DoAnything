import test from 'node:test';
import assert from 'node:assert/strict';
import { capResult, limitOpResult, EXTENSION_OPS } from './protocol.ts';

test('op list has no duplicates and includes phase 1 + 2 ops', () => {
  assert.equal(new Set(EXTENSION_OPS).size, EXTENSION_OPS.length);
  for (const op of ['tabs', 'eval', 'shot', 'open', 'close', 'watch', 'unwatch', 'net', 'req', 'har', 'console', 'inspect', 'listeners', 'ax', 'sources', 'source', 'coverage', 'click', 'type', 'key', 'nav', 'wait']) assert.ok((EXTENSION_OPS as readonly string[]).includes(op), op);
});

test('capResult', () => {
  assert.deepEqual(capResult({ a: 1 }), { a: 1 });
  assert.equal(capResult(undefined), null);
  const r = capResult('x'.repeat(50), 10) as string;
  assert.match(r, /truncated: result was 52 chars, cap 10/);
  assert.ok(r.startsWith('"xxxxxxxxx'));
});

test('limitOpResult errors instead of truncating', () => {
  assert.deepEqual(limitOpResult({ a: 1 }, 100), { a: 1 });
  assert.equal(limitOpResult(undefined), undefined);
  assert.throws(() => limitOpResult('x'.repeat(200), 100), /result too large.*nothing was truncated/);
  assert.throws(() => limitOpResult('é'.repeat(60), 100), /result too large/); // 120 bytes, 62 chars
  assert.deepEqual(limitOpResult('é'.repeat(40), 100), 'é'.repeat(40));
});
