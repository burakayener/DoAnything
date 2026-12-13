import assert from 'node:assert/strict';
import test from 'node:test';
import { keyEvents, keySpec } from './keys.ts';

test('named keys, case-insensitive', () => {
  assert.deepEqual(keySpec('enter'), { key: 'Enter', code: 'Enter', vk: 13, text: '\r' });
  assert.equal(keySpec('arrowdown').vk, 40);
  assert.equal(keySpec('Escape').text, undefined);
  assert.deepEqual([keySpec('Space').key, keySpec('Space').vk], [' ', 32]);
});

test('printable chars carry text on keyDown only', () => {
  const [d, u] = keyEvents('a') as Record<string, unknown>[];
  assert.deepEqual([d!.type, d!.key, d!.code, d!.windowsVirtualKeyCode, d!.text], ['keyDown', 'a', 'KeyA', 65, 'a']);
  assert.deepEqual([u!.type, 'text' in u!], ['keyUp', false]);
  assert.equal(keySpec('7').code, 'Digit7');
});

test('unknown keys are rejected', () => {
  assert.throws(() => keySpec('F13'), /unknown key/);
  assert.throws(() => keySpec(''), /unknown key/);
});
