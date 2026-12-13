import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHar } from '../shared/har.ts';
import { formatConsoleEntry } from '../shared/consolelog.ts';
import { formatDetail, isApi, netLines } from '../shared/netlog.ts';
import { createBidiConsole } from './console.ts';
import { createBidiNetLog, headerRecord } from './netlog.ts';

const h = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, value: { type: 'string', value } }));
const req = (id: string, url: string, o: any = {}) => ({
  request: id, url, method: 'GET', headers: h({ Accept: '*/*' }), bodySize: 0, destination: '', initiatorType: 'fetch',
  timings: { requestTime: 1000, requestStart: 1002, responseStart: 1010 }, ...o,
});
const ev = (log: ReturnType<typeof createBidiNetLog>, method: string, p: any) => log.handle(`network.${method}`, { context: 'c1', redirectCount: 0, ...p });
const resp = (o: any = {}) => ({ url: 'x', protocol: 'h2', status: 200, statusText: 'OK', headers: h({ 'Content-Type': 'application/json' }), mimeType: 'application/json', bytesReceived: 50, bodySize: 20, ...o });

test('redirect chain: same request id, higher redirectCount ends the previous entry', () => {
  const l = createBidiNetLog();
  ev(l, 'beforeRequestSent', { timestamp: 5000, request: req('r1', 'http://a/redir') });
  ev(l, 'responseStarted', { timestamp: 5003, request: req('r1', 'http://a/redir'), response: resp({ status: 302, statusText: 'Found', headers: h({ Location: '/api' }), mimeType: '' }) });
  ev(l, 'beforeRequestSent', { timestamp: 5004, redirectCount: 1, request: req('r1', 'http://a/api') });
  ev(l, 'responseStarted', { timestamp: 5006, redirectCount: 1, request: req('r1', 'http://a/api'), response: resp() });
  ev(l, 'responseStarted', { timestamp: 5007, redirectCount: 0, request: req('r1', 'http://a/redir'), response: resp({ status: 500 }) }); // stale hop
  ev(l, 'responseCompleted', { timestamp: 5010, redirectCount: 1, request: req('r1', 'http://a/api'), response: resp() });
  const [a, b] = l.entries();
  assert.equal(a!.redirectTo, b!.n);
  assert.equal(a!.status, 302);
  assert.equal(a!.end, 5.004);
  assert.equal(b!.status, 200);
  assert.equal(b!.size, 20);
  assert.equal(b!.end, 5.01);
  assert.deepEqual(b!.timing, { requestTime: 5.004, sendStart: 2, sendEnd: 2, receiveHeadersEnd: 10 });
  assert.equal(netLines(l.entries(), { all: true }), '1  GET  302  Fetch  4  -  http://a/redir\n2  GET  200  Fetch  6  20  http://a/api');
});

test('failed fetch: ERR row, error text in the detail', () => {
  const l = createBidiNetLog();
  ev(l, 'beforeRequestSent', { timestamp: 1000, request: req('r2', 'http://a/nope') });
  ev(l, 'fetchError', { timestamp: 1001, request: req('r2', 'http://a/nope'), errorText: 'NS_ERROR_CONNECTION_REFUSED' });
  assert.equal(netLines(l.entries()), '1  GET  ERR  Fetch  1  -  http://a/nope');
  assert.match(formatDetail(l.get(1)!), /status: NS_ERROR_CONNECTION_REFUSED/);
});

test('POST: hasPostData from bodySize, headers repeat-joined, post data shown', () => {
  const l = createBidiNetLog();
  const q = req('r3', 'http://a/api', { method: 'POST', bodySize: 7, headers: [...h({ 'Content-Type': 'application/json' }), ...h({ 'X-A': '1' }), ...h({ 'X-A': '2' })] });
  ev(l, 'beforeRequestSent', { timestamp: 1000, request: q });
  const e = l.get(1)!;
  assert.equal(e.hasPostData, true);
  assert.equal(e.reqHeaders['X-A'], '1, 2');
  const out = formatDetail({ ...e, postData: '{"a":1}' }, { body: '{"ok":true}' });
  assert.match(out, /^POST http:\/\/a\/api/);
  assert.match(out, /post data:\n\{\n {2}"a": 1/);
});

test('binary body goes to the HAR as base64, type map and API filter', () => {
  const l = createBidiNetLog();
  ev(l, 'beforeRequestSent', { timestamp: 1000, request: req('r4', 'http://a/bin', { initiatorType: null, destination: 'image' }) });
  ev(l, 'responseCompleted', { timestamp: 1002, request: req('r4', 'http://a/bin'), response: resp({ mimeType: 'image/png', bodySize: 8 }) });
  ev(l, 'beforeRequestSent', { timestamp: 1000, request: req('r5', 'http://a/x', { initiatorType: 'xmlhttprequest' }) });
  assert.deepEqual(l.entries().map((e) => e.type), ['Image', 'XHR']);
  assert.deepEqual(l.entries().map(isApi), [false, true]);
  const har: any = buildHar(l.entries(), { bodies: new Map([[1, { text: 'iVBORwABAv8=', base64Encoded: true }]]) });
  assert.equal(har.log.entries[0].response.content.encoding, 'base64');
  assert.equal(har.log.entries[0].response.content.text, 'iVBORwABAv8=');
});

test('untrusted input: junk events are dropped, headers tolerate bad shapes', () => {
  const l = createBidiNetLog();
  for (const p of [null, {}, { request: 5 }, { request: { request: 1 }, redirectCount: 'x' }]) l.handle('network.beforeRequestSent', p);
  l.handle('network.responseStarted', { request: { request: 'zz' } });
  l.handle('network.nothing', {});
  assert.equal(l.entries().length, 0);
});

test('headerRecord', () => {
  assert.deepEqual(headerRecord(undefined), {});
  assert.deepEqual(headerRecord([{ name: 'a', value: { type: 'base64', value: 'aGk=' } }, { nope: 1 }]), { a: 'hi' });
});

test('console: levels, Uncaught prefix, location', () => {
  const c = createBidiConsole();
  const frame = [{ url: 'http://a/', functionName: '', lineNumber: 6, columnNumber: 1 }];
  c.handle('log.entryAdded', { type: 'console', method: 'log', level: 'info', text: 'hello', stackTrace: { callFrames: frame } });
  c.handle('log.entryAdded', { type: 'console', method: 'warn', level: 'warn', text: 'careful' });
  c.handle('log.entryAdded', { type: 'javascript', level: 'error', text: 'Error: boom', stackTrace: { callFrames: frame } });
  c.handle('network.fetchError', {});
  c.handle('log.entryAdded', null);
  assert.deepEqual(c.entries().map(formatConsoleEntry), ['log  hello  (http://a/:7)', 'warn  careful', 'error  Uncaught Error: boom  (http://a/:7)']);
});
