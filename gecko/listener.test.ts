import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkListener, parseLsof } from './listener.ts';

const out = 'p42\ncMacOS\nu501\nn127.0.0.1:9333\nn[::1]:9333\n';

test('parseLsof reads pid, command and addresses', () => {
  assert.deepEqual(parseLsof(out), [{ pid: 42, command: 'MacOS', uid: 501, addrs: ['127.0.0.1:9333', '[::1]:9333'] }]);
  assert.deepEqual(parseLsof(''), []);
});

test('checkListener: match by pid, by binary name, mismatch, wildcard, empty', () => {
  const bin = '/Applications/Zen.app/Contents/MacOS/zen';
  assert.equal(checkListener(out, 9333, 'Zen', bin, [42], 501), undefined);
  assert.equal(checkListener('p9\nczen\nu501\nn127.0.0.1:9333\n', 9333, 'Zen', bin, [], 501), undefined);
  assert.match(checkListener(out, 9333, 'Zen', bin, [], 501)!, /port 9333 is held by "MacOS" \(pid 42\), not Zen/);
  assert.match(checkListener('p9\nczen\nu501\nn*:9333\n', 9333, 'Zen', bin, [], 501)!, /not loopback only/);
  assert.match(checkListener('', 9333, 'Zen', bin, [], 501)!, /cannot tell which process/);
});

test('checkListener: uid must be ours', () => {
  const bin = '/x/zen', z = 'p9\nczen\nu501\nn127.0.0.1:9333\n';
  assert.equal(checkListener(z, 9333, 'Zen', bin, [], 501), undefined);
  assert.match(checkListener(z, 9333, 'Zen', bin, [], 502)!, /held by uid 501 \(pid 9\), not you \(uid 502\)/);
  assert.match(checkListener('p9\nczen\nn127.0.0.1:9333\n', 9333, 'Zen', bin, [], 501)!, /uid unknown/);
  assert.equal(checkListener('p9\nczen\nn127.0.0.1:9333\n', 9333, 'Zen', bin, [], null), undefined);
});

test('checkListener: name match is exact or the lsof 9-char truncation', () => {
  const at = (c: string, bin: string) => checkListener(`p9\nc${c}\nu501\nn127.0.0.1:9333\n`, 9333, 'B', bin, [], 501);
  assert.equal(at('zen', '/x/zen'), undefined);
  assert.equal(at('firefox-b', '/x/firefox-bin'), undefined);
  assert.match(at('z', '/x/zen')!, /held by "z"/);
  assert.match(at('zen-evil', '/x/zen')!, /held by/);
  assert.match(at('firefox', '/x/firefox-bin')!, /held by/);
});
