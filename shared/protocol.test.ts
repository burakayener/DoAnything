import test from 'node:test';
import assert from 'node:assert/strict';
import { EXTENSION_OPS } from './protocol.ts';

test('op list has no duplicates and includes phase 1 + 2 ops', () => {
  assert.equal(new Set(EXTENSION_OPS).size, EXTENSION_OPS.length);
  for (const op of ['tabs', 'eval', 'shot', 'open', 'close', 'watch', 'unwatch', 'net', 'req', 'har', 'console', 'inspect', 'listeners', 'ax', 'sources', 'source', 'coverage', 'click', 'type', 'key', 'nav', 'wait']) assert.ok((EXTENSION_OPS as readonly string[]).includes(op), op);
});
