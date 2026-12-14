import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkListener, parseLsof } from './listener.ts';

const out = 'p42\ncMacOS\nn127.0.0.1:9333\nn[::1]:9333\n';

test('parseLsof reads pid, command and addresses', () => {
  assert.deepEqual(parseLsof(out), [{ pid: 42, command: 'MacOS', addrs: ['127.0.0.1:9333', '[::1]:9333'] }]);
  assert.deepEqual(parseLsof(''), []);
});

test('checkListener: match by pid, by binary name, mismatch, wildcard, empty', () => {
  const bin = '/Applications/Zen.app/Contents/MacOS/zen';
  assert.equal(checkListener(out, 9333, 'Zen', bin, [42]), undefined);
  assert.equal(checkListener('p9\nczen\nn127.0.0.1:9333\n', 9333, 'Zen', bin, []), undefined);
  assert.match(checkListener(out, 9333, 'Zen', bin, [])!, /port 9333 is held by "MacOS" \(pid 42\), not Zen/);
  assert.match(checkListener('p9\nczen\nn*:9333\n', 9333, 'Zen', bin, [])!, /not loopback only/);
  assert.match(checkListener('', 9333, 'Zen', bin, [])!, /cannot tell which process/);
});
