import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCoverage } from './coverage.ts';

const fn = (functionName: string, startOffset: number, count: number) => ({ functionName, isBlockCoverage: false, ranges: [{ startOffset, endOffset: startOffset + 10, count }] });
const result = [
  { scriptId: '1', url: 'https://a.com/app.js', functions: [fn('', 0, 1), fn('onClick', 120, 2), fn('unused', 300, 0)] },
  { scriptId: '2', url: '', functions: [fn('', 50, 1)] },
];

test('only executed functions, grouped by script, offset fallback', () => {
  assert.equal(formatCoverage(result, { '2': 'https://a.com/inline.html' }), 'onClick https://a.com/app.js@120 2\n(anonymous) https://a.com/inline.html@50 1');
});

test('offsetToLine and cap', () => {
  assert.equal(formatCoverage(result, {}, { offsetToLine: (_id, o) => o / 10 }).split('\n')[0], 'onClick https://a.com/app.js:12 2');
  assert.equal(formatCoverage(result, {}, { maxLines: 1 }), 'onClick https://a.com/app.js@120 2\n… 1 more');
});
