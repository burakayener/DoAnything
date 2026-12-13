import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleInspect } from './inspect.ts';
import { createGecko } from './session.ts';

const loc = { tabId: 1, context: 'c1', url: 'http://a/', active: true, windowId: 1, nonce: 'n' };
const ok = (value: unknown) => ({ type: 'success', result: { type: 'string', value: typeof value === 'string' ? value : JSON.stringify(value) } });
const INFO = { url: 'http://a/', title: 'T', local: ['k1', 'k2'], session: [], res: { script: 2 }, sw: [], mcp: null };
const LIST = [{ text: 'var a=1;\n//# sourceMappingURL=a.js.map' }, { url: 'http://a/x.js', length: 40 }, { url: 'http://cdn/y.js' }];

function fake(over: Record<string, (p: any) => any> = {}) {
  const calls: [string, any][] = [];
  const bidi = {
    async send(method: string, params: any = {}) {
      calls.push([method, params]);
      if (method === 'session.subscribe') return { subscription: 's' };
      if (over[method]) return over[method]!(params);
      if (method === 'script.evaluate') return ok(params.expression.includes('document.scripts') ? LIST : params.expression.includes('fetch(') ? 'line1\nfoo()\nline3' : INFO);
      return {};
    },
    on: () => () => {},
    close() {},
  };
  return { g: createGecko(async () => ({ bidi, end: async () => {} })), calls };
}
const run = (g: any, req: any) => handleInspect(g, { id: 1, tab: 1, ...req }, loc);

test('unsupported ops share one wording', async () => {
  const { g, calls } = fake();
  await assert.rejects(run(g, { op: 'listeners', selector: 'a' }), /^Error: listeners is not available in Firefox\/Zen \(no API exposes event listeners\); try: da source <tab> <url> --grep addEventListener$/);
  await assert.rejects(run(g, { op: 'ax' }), /^Error: ax is not available in Firefox\/Zen \(WebDriver BiDi has no accessibility tree\)$/);
  await assert.rejects(run(g, { op: 'coverage', action: 'start' }), /^Error: coverage is not available in Firefox\/Zen \(no debugger API\)$/);
  assert.equal(calls.length, 0);
});

test('shot returns a png data url', async () => {
  const { g, calls } = fake({ 'browsingContext.captureScreenshot': () => ({ data: 'QUJD' }) });
  assert.equal(await run(g, { op: 'shot' }), 'data:image/png;base64,QUJD');
  assert.deepEqual(calls.find((c) => c[0] === 'browsingContext.captureScreenshot')![1], { context: 'c1' });
});

test('inspect: frames, scripts, storage, cookies filtered to frame hosts', async () => {
  const { g } = fake({
    'browsingContext.getTree': () => ({ contexts: [{ url: 'http://a/', children: [{ url: 'http://sub.b.com/f', children: [] }, { url: 'about:blank', children: [] }] }] }),
    'storage.getCookies': (p) => (p.partition.context === 'c1' ? { cookies: [{ name: 'sid', domain: '.b.com', httpOnly: true }, { name: 'x', domain: 'other.com' }] } : {}),
  });
  assert.equal(await run(g, { op: 'inspect' }), [
    'url: http://a/', 'title: T', 'frames: 3', 'scripts: 3', 'localStorage: 2 k1, k2', 'sessionStorage: 0',
    'cookies: 1', '  sid  .b.com  httpOnly', 'serviceWorkers: 0', 'resources: script 2',
  ].join('\n'));
});

test('sources: note line, ids d1..dN, inline map, external size', async () => {
  const { g } = fake();
  assert.equal(await run(g, { op: 'sources' }), [
    '(Zen/Firefox: <script> elements and loaded script files only; eval and worker scripts are not listed)',
    'd1  (inline)  38  map a.js.map',
    'd2  http://a/x.js  40',
    'd3  http://cdn/y.js  ?',
  ].join('\n'));
});

test('source: inline text, external fetch, grep, lines, errors', async () => {
  const { g, calls } = fake();
  assert.equal(await run(g, { op: 'source', query: 'd1' }), '1: var a=1;\n2: //# sourceMappingURL=a.js.map');
  assert.equal(await run(g, { op: 'source', query: 'x.js', lines: '2:2' }), '2: foo()');
  assert.equal(await run(g, { op: 'source', query: 'd3', grep: 'foo' }), '2: foo()');
  assert.match(calls.at(-1)![1].expression, /fetch\(/);
  assert.match(calls.at(-1)![1].expression, /"http:\/\/cdn\/y\.js"/);
  await assert.rejects(run(g, { op: 'source', query: '.js' }), /ambiguous/);
  await assert.rejects(run(g, { op: 'source', query: 'zzz' }), /no script matches "zzz" \(run "da sources"\)/);
  await assert.rejects(run(g, { op: 'source', query: 'd2', lines: 'x' }), /--lines must look like a:b/);
});

test('source: fetch failure names the watch fix', async () => {
  const { g } = fake({ 'script.evaluate': (p) => (p.expression.includes('fetch(') ? { type: 'exception', exceptionDetails: { text: 'NetworkError' } } : ok(LIST)) });
  await assert.rejects(run(g, { op: 'source', query: 'd3' }), /could not fetch http:\/\/cdn\/y\.js \(NetworkError\); run "da watch 1 --reload" first/);
});

test('source: external body comes from getData when watched', async () => {
  const { g, calls } = fake({ 'network.getData': () => ({ bytes: { type: 'string', value: 'from-cache' } }), 'network.addDataCollector': () => ({ collector: 'col' }) });
  await g.withTab(loc, async (s) => {
    await g.startWatch(s);
    s.net.handle('network.beforeRequestSent', { request: { request: 'r1', url: 'http://cdn/y.js', method: 'GET', headers: [] }, timestamp: 1, redirectCount: 0 });
    s.net.handle('network.responseCompleted', { request: { request: 'r1', url: 'http://cdn/y.js', method: 'GET', headers: [] }, response: { status: 200, headers: [] }, timestamp: 2, redirectCount: 0 });
  });
  assert.equal(await run(g, { op: 'source', query: 'd3' }), '1: from-cache');
  assert.ok(!calls.some((c) => c[0] === 'script.evaluate' && String(c[1].expression).includes('fetch(')));
  await g.shutdown();
});

test('sources/source: child frame scripts follow the top frame, fetched from their own context', async () => {
  const FR = [{ text: 'var f=1;' }, { url: 'http://a/fr.js', length: 9 }];
  const { g, calls } = fake({
    'browsingContext.getTree': () => ({ contexts: [{ context: 'c1', children: [{ context: 'c2', children: [] }, { context: 'c3', children: [] }] }] }),
    'script.evaluate': (p) => (p.expression.includes('document.scripts') ? ok(p.target.context === 'c1' ? LIST : p.target.context === 'c2' ? FR : ok([]).result) : p.expression.includes('fetch(') ? ok('x\nfoo()') : ok(INFO)),
  });
  assert.equal(String(await run(g, { op: 'sources' })).split('\n').slice(4).join('\n'), 'd4  (inline)  8\nd5  http://a/fr.js  9');
  assert.equal(await run(g, { op: 'source', query: 'fr.js', lines: '2:2' }), '2: foo()');
  const f = calls.findLast((c) => String(c[1].expression).includes('fetch('))!;
  assert.equal(f[1].target.context, 'c2');
});
