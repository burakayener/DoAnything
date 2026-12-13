import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispositionName } from './gmfetch.ts';

test('dispositionName', () => {
  assert.equal(dispositionName(null), '');
  assert.equal(dispositionName('attachment; filename="a b.zip"'), 'a b.zip');
  assert.equal(dispositionName("attachment; filename*=UTF-8''a%20b.zip"), 'a b.zip');
  assert.equal(dispositionName("attachment; filename*=UTF-8''%E0%A4%A"), '');
});
