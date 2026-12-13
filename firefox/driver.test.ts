import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDriver } from './driver.ts';
import { createGecko } from './session.ts';

const R = { tabId: 3, url: 'http://a/', active: true, windowId: 1, nonce: 'n1' };

function setup(askErr?: string) {
  const calls: [string, any][] = [];
  const asked: any[] = [];
  const bidi = {
    async send(method: string, params: any = {}) {
      calls.push([method, params]);
      if (method === 'session.subscribe') return { subscription: 's' };
      if (method === 'browsingContext.getTree') return { contexts: [{ context: 'c1', url: 'http://a/' }] };
      if (method === 'script.evaluate') {
        if (params.expression.startsWith('delete')) return {};
        const loc = params.expression.includes('doanything.locate');
        return { type: 'success', result: { type: 'string', value: loc ? 'n1' : '{"url":"http://b/","title":"t"}' } };
      }
      if (method === 'script.callFunction') return { type: 'success', result: { type: 'string', value: '{"url":"http://b/","title":"t"}' } };
      return {};
    },
    on: () => () => {},
    close() {},
  };
  const gecko = createGecko(async () => ({ bidi, end: async () => {} }));
  const d = createDriver({ app: 'zen', gecko, askExtension: async (r) => (asked.push(r), askErr ? Promise.reject(new Error(askErr)) : R) });
  return { d, calls, asked };
}

test('handles only devtools ops', () => {
  const { d } = setup();
  for (const op of ['watch', 'net', 'click', 'nav', 'inspect', 'shot', 'coverage']) assert.ok(d.handles(op), op);
  for (const op of ['tabs', 'eval', 'open', 'close', 'status', 'locate']) assert.ok(!d.handles(op), op);
});

test('locates through the extension, then dispatches to BiDi', async () => {
  const { d, calls, asked } = setup();
  await d.handle({ id: 1, op: 'nav', tab: 'a.com', url: 'http://b/' });
  assert.deepEqual(asked, [{ op: 'locate', tab: 'a.com' }]);
  assert.ok(calls.some(([m, p]) => m === 'script.evaluate' && p.target?.context === 'c1' && !p.expression.includes('doanything')));
});

test('unavailable ops and locate failures are thrown as plain errors', async () => {
  const { d } = setup();
  await assert.rejects(d.handle({ id: 1, op: 'ax', tab: 3 }), /ax is not available in Firefox\/Zen/);
  const bad = setup('no tab matches "zz"');
  await assert.rejects(bad.d.handle({ id: 1, op: 'inspect', tab: 'zz' }), /no tab matches "zz"/);
  assert.equal(bad.calls.some(([m]) => m === 'browsingContext.navigate'), false);
});
