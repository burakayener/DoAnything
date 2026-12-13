import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAx } from './ax.ts';
import type { AXNode } from './ax.ts';

const n = (nodeId: string, role: string, name: string, childIds: string[] = [], o: Partial<AXNode> = {}): AXNode => ({ nodeId, role: { value: role }, name: { value: name }, childIds, ...o });
const tree: AXNode[] = [
  n('1', 'RootWebArea', 'Home', ['2', '3']),
  n('2', 'none', '', ['4'], { parentId: '1', ignored: true }),
  n('3', 'heading', 'Title', [], { parentId: '1' }),
  n('4', 'button', 'Save  now', ['5'], { parentId: '2' }),
  n('5', 'StaticText', '', [], { parentId: '4' }),
];

test('ignored nodes are skipped but children kept at the same depth', () => {
  assert.equal(formatAx(tree), 'RootWebArea "Home"\n  button "Save now"\n    StaticText\n  heading "Title"');
});

test('rootId limits to subtree', () => {
  assert.equal(formatAx(tree, { rootId: '4' }), 'button "Save now"\n  StaticText');
});

test('depth and line caps report what was dropped', () => {
  assert.equal(formatAx(tree, { maxDepth: 1 }), 'RootWebArea "Home"\n  button "Save now"\n  heading "Title"\n… 1 more nodes (depth/size cap)');
  assert.equal(formatAx(tree, { maxLines: 2 }), 'RootWebArea "Home"\n  button "Save now"\n… 2 more nodes (depth/size cap)');
});

test('empty and cyclic input terminate', () => {
  assert.equal(formatAx([]), '');
  assert.equal(formatAx([n('a', 'x', '', ['b']), n('b', 'y', '', ['a'], { parentId: 'a' })]), 'x\n  y');
});
