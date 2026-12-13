import { redactHeaders } from './redact.ts';
import type { Headers } from './redact.ts';
import { durationMs } from './netlog.ts';
import type { NetEntry } from './netlog.ts';

export type HarBody = { text: string; base64Encoded?: boolean };

const pairs = (h: Headers) => Object.entries(h).map(([name, value]) => ({ name, value }));
const header = (h: Headers | undefined, name: string) => Object.entries(h ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];

export function buildHar(entries: NetEntry[], opts: { raw?: boolean; bodies?: Map<number, HarBody> } = {}) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'DoAnything', version: '1' },
      entries: entries.map((e) => {
        const total = Math.max(0, durationMs(e) ?? 0);
        const t = e.timing;
        const send = t ? Math.max(0, (t.sendEnd ?? 0) - (t.sendStart ?? 0)) : 0;
        const wait = t?.receiveHeadersEnd !== undefined ? Math.max(0, t.receiveHeadersEnd - (t.sendEnd ?? 0)) : total;
        const receive = t?.receiveHeadersEnd !== undefined ? Math.max(0, total - t.receiveHeadersEnd) : 0;
        const body = opts.bodies?.get(e.n);
        const mimeType = e.mimeType ?? header(e.resHeaders, 'content-type') ?? '';
        let query: { name: string; value: string }[] = [];
        try {
          query = [...new URL(e.url).searchParams].map(([name, value]) => ({ name, value }));
        } catch {}
        const reqMime = header(e.reqHeaders, 'content-type') ?? '';
        return {
          startedDateTime: new Date((e.wallTime ?? 0) * 1000).toISOString(),
          time: send + wait + receive,
          request: {
            method: e.method, url: e.url, httpVersion: e.protocol ?? 'HTTP/1.1', cookies: [],
            headers: pairs(redactHeaders(e.reqHeaders, opts.raw)), queryString: query, headersSize: -1,
            bodySize: e.postData ? e.postData.length : 0,
            ...(e.postData ? { postData: { mimeType: reqMime, text: e.postData } } : {}),
          },
          response: {
            status: e.status ?? 0, statusText: e.statusText ?? '', httpVersion: e.protocol ?? 'HTTP/1.1', cookies: [],
            headers: pairs(redactHeaders(e.resHeaders, opts.raw)),
            content: { size: e.size ?? 0, mimeType, ...(body ? { text: body.text, ...(body.base64Encoded ? { encoding: 'base64' } : {}) } : {}) },
            redirectURL: header(e.resHeaders, 'location') ?? '', headersSize: -1, bodySize: e.size ?? -1,
            ...(e.error ? { _error: e.error } : {}),
          },
          cache: {},
          timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send, wait, receive },
        };
      }),
    },
  };
}
