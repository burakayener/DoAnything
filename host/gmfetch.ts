// GM_xmlhttpRequest calls allowed only by `@connect *`, made here so the address the socket really connects to can be
// checked (a worker cannot see it, so a name that re-resolves to 10.x would get through). No cookies, no redirects.
import { isLocalHost } from '../shared/gm.ts';
import { errMsg } from '../shared/error.ts';
import { GM_CHUNK } from '../shared/protocol.ts';
import type { GmFetchReq, GmFetchResult } from '../shared/protocol.ts';
import { pinnedFetch, resolveAll } from './assets.ts';

export const MAX_BODY = 16 * 1024 * 1024;
const MAX_MS = 120_000;
// What fetch() refuses to send; a script setting one gets it dropped, as in the extension.
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/i;

// One byte budget for every body being read or held, so parallel requests cannot exhaust the host's memory.
const BUDGET = 64 * 1024 * 1024;
let used = 0;
const aborts = new Map<string, AbortController>();
const held = new Map<string, { buf: Buffer; timer: NodeJS.Timeout }>();
const refused = (ip: string, host: string) => new Error(`@connect * does not reach private address ${ip}${ip === host ? '' : ` (${host})`}; list the host in @connect to allow it`);

export async function gmFetch(key: string, q: GmFetchReq, fetchImpl: typeof fetch = pinnedFetch, lookup = resolveAll): Promise<GmFetchResult> {
  const u = new URL(q.url);
  if (!/^https?:$/.test(u.protocol)) throw new Error(`only http(s) URLs: ${u.protocol}`);
  const ac = new AbortController();
  aborts.set(key, ac);
  const timer = setTimeout(() => ac.abort(new Error('timed out')), q.timeout > 0 ? Math.min(q.timeout, MAX_MS) : MAX_MS);
  try {
    // An early, clear error; pinnedLookup repeats the check on the addresses actually connected to.
    const ips = isLocalHost(u.hostname) ? [u.hostname] : await lookup(u.hostname).catch((e) => (ac.signal.aborted ? [] : Promise.reject(new Error(`request failed: ${errMsg(e)}`))));
    const bad = ips.find(isLocalHost);
    if (bad) throw refused(bad, u.hostname);
    const body = q.body?.b64 != null ? Buffer.from(q.body.b64, 'base64') : q.body?.text;
    const headers = q.headers.filter(([k]) => !FORBIDDEN.test(k));
    const r = await (fetchImpl as (u: string, i: object) => Promise<Response>)(u.href, { method: q.method, headers, body, redirect: 'manual', signal: ac.signal }).catch((e) => {
      const m = /refusing a local address: (\S+) \((\S+)\)/.exec(errMsg(e));
      throw ac.signal.aborted ? ac.signal.reason : m ? refused(m[2]!, m[1]!) : new Error(`request failed: ${errMsg(e)}`);
    });
    // Same rule as the extension's redirect: 'error': a redirect is not followed, the script requests the target itself.
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.has('location')) {
      void r.body?.cancel().catch(() => {});
      throw new Error('request failed (redirects are not followed)');
    }
    const parts: Buffer[] = [];
    let n = 0;
    try {
      for await (const c of r.body ?? []) {
        if ((n += c.length) > MAX_BODY) throw new Error(`response is over ${MAX_BODY} bytes`);
        if ((used += c.length) > BUDGET) throw (void (used -= c.length), new Error('too many large @connect * responses at once; try again'));
        parts.push(Buffer.from(c));
      }
    } catch (e) {
      used -= parts.reduce((a, p) => a + p.length, 0);
      throw ac.signal.aborted ? ac.signal.reason : e;
    }
    const buf = Buffer.concat(parts);
    const chunks = Math.ceil(buf.length / GM_CHUNK);
    if (chunks) held.set(key, { buf, timer: setTimeout(() => free(key), MAX_MS).unref() });
    else used -= buf.length;
    return { status: r.status, statusText: r.statusText, finalUrl: u.href, headers: [...r.headers].map(([k, v]) => `${k}: ${v}`).join('\r\n'), mime: r.headers.get('content-type') ?? '', chunks };
  } finally {
    clearTimeout(timer);
    aborts.delete(key);
  }
}

function free(key: string): void {
  const h = held.get(key);
  if (h) (clearTimeout(h.timer), held.delete(key), (used -= h.buf.length));
}

// The n-th piece of a finished response, base64; the last one frees it.
export function gmChunk(key: string, n: number): string {
  const h = held.get(key);
  if (!h) throw new Error('response is gone');
  const end = (n + 1) * GM_CHUNK;
  if (end >= h.buf.length) free(key);
  return h.buf.subarray(n * GM_CHUNK, end).toString('base64');
}

export function gmAbort(key: string): void {
  aborts.get(key)?.abort(new Error('aborted'));
  free(key);
}
