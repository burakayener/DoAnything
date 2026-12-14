import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GM_CHUNK } from '../shared/protocol.ts';
import { MAX_NATIVE_MESSAGE } from './assets.ts';
import { gmAbort, gmChunk, gmFetch, MAX_BODY } from './gmfetch.ts';

const req = (url: string, o: object = {}) => ({ method: 'GET', url, headers: [] as [string, string][], timeout: 0, ...o });
const pub = async () => ['93.184.216.34'];
const reply = (body: BodyInit | null = 'ok', init: ResponseInit = {}) => (async () => new Response(body, init)) as unknown as typeof fetch;
const pull = (key: string, chunks: number) => Buffer.from(Array.from({ length: chunks }, (_, n) => gmChunk(key, n)).join(''), 'base64');

test('public host ok, http allowed, head and body come back', async () => {
  const seen: string[] = [];
  const f = (async (u: string, i: { method: string; redirect: string }) => (seen.push(u, i.method, i.redirect), new Response('hello', { status: 201, headers: { 'content-type': 'text/x' } }))) as unknown as typeof fetch;
  const r = await gmFetch('k1', req('http://x.example.org/a?b=1', { method: 'POST' }), f, pub);
  assert.deepEqual(seen, ['http://x.example.org/a?b=1', 'POST', 'manual']);
  assert.equal(r.status, 201);
  assert.equal(r.mime, 'text/x');
  assert.equal(r.finalUrl, 'http://x.example.org/a?b=1');
  assert.equal(pull('k1', r.chunks).toString(), 'hello');
});

test('private addresses are refused, by literal, by resolved name and by the connected socket', async () => {
  let called = false;
  const f = (async () => ((called = true), new Response('x'))) as unknown as typeof fetch;
  await assert.rejects(gmFetch('k2', req('http://192.168.1.10/'), f, pub), /does not reach private address 192\.168\.1\.10; list the host in @connect/);
  await assert.rejects(gmFetch('k3', req('https://router.example.com/'), f, async () => ['93.184.216.34', '10.0.0.5']), /private address 10\.0\.0\.5 \(router\.example\.com\); list the host in @connect to allow it/);
  assert.ok(!called);
  // a rebind between the check and the connect: pinnedLookup's error is turned into the same text
  const rebound = (async () => { throw new Error('refusing a local address: evil.example.com (10.1.2.3)'); }) as unknown as typeof fetch;
  await assert.rejects(gmFetch('k4', req('https://evil.example.com/'), rebound, pub), /private address 10\.1\.2\.3 \(evil\.example\.com\)/);
});

test('a redirect is not followed, even to a private address', async () => {
  const f = reply(null, { status: 302, headers: { location: 'http://10.0.0.1/' } });
  await assert.rejects(gmFetch('k5', req('https://x.example.org/'), f, pub), /redirects are not followed/);
});

test('forbidden request headers are dropped', async () => {
  let got: [string, string][] = [];
  const f = (async (_u: string, i: { headers: [string, string][] }) => ((got = i.headers), new Response('x'))) as unknown as typeof fetch;
  await gmFetch('k6', req('https://x.example.org/', { headers: [['Cookie', 'a=b'], ['X-Mine', '1'], ['Host', 'evil']] }), f, pub);
  assert.deepEqual(got, [['X-Mine', '1']]);
});

test('a body over the cap is refused', async () => {
  const big = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(MAX_BODY / 4 + 1)) });
  await assert.rejects(gmFetch('k7', req('https://x.example.org/'), reply(big), pub), /response is over/);
});

test('a body over 1 MB travels in chunks that each fit a native message, binary intact', async () => {
  const data = Buffer.alloc(2_500_000);
  for (let i = 0; i < data.length; i++) data[i] = (i * 31 + 7) & 255;
  const r = await gmFetch('k8', req('https://x.example.org/'), reply(data), pub);
  assert.equal(r.chunks, Math.ceil(data.length / GM_CHUNK));
  assert.ok(r.chunks > 3);
  for (let n = 0; n < r.chunks; n++) {
    const c = gmChunk('k8', n);
    assert.ok(JSON.stringify({ id: 1, ok: true, result: c }).length < MAX_NATIVE_MESSAGE);
    if (n === 0) assert.ok(Buffer.from(c, 'base64').equals(data.subarray(0, GM_CHUNK)));
  }
  assert.throws(() => gmChunk('k8', 0), /gone/); // freed after the last
  const r2 = await gmFetch('k9', req('https://x.example.org/'), reply(data), pub);
  assert.ok(pull('k9', r2.chunks).equals(data));
});

test('an empty body has no chunks', async () => {
  assert.equal((await gmFetch('k10', req('https://x.example.org/'), reply(''), pub)).chunks, 0);
});

test('abort and timeout reject the request', async () => {
  const hang = ((_u: string, i: { signal: AbortSignal }) => new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(i.signal.reason)))) as unknown as typeof fetch;
  const p = gmFetch('k11', req('https://x.example.org/'), hang, pub);
  setTimeout(() => gmAbort('k11'), 10);
  await assert.rejects(p, /aborted/);
  await assert.rejects(gmFetch('k12', req('https://x.example.org/', { timeout: 20 }), hang, pub), /timed out/);
});

test('a global byte budget fails a request that would exceed it, and frees on chunk-out', async () => {
  const body = () => Buffer.alloc(13 * 1024 * 1024);
  const rs = [];
  for (let i = 0; i < 4; i++) rs.push(await gmFetch(`b${i}`, req('https://x.example.org/'), reply(body()), pub));
  await assert.rejects(gmFetch('b4', req('https://x.example.org/'), reply(body()), pub), /too many large @connect \* responses at once/);
  pull('b0', rs[0]!.chunks);
  await gmFetch('b5', req('https://x.example.org/'), reply(body()), pub);
  gmAbort('b5');
  for (let i = 1; i < 4; i++) gmAbort(`b${i}`);
});
