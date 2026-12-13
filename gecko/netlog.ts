import { NET_MAX, type NetEntry, type NetLog } from '../shared/netlog.ts';

type P = any; // BiDi params are untrusted JSON; every field is read defensively

const TYPE: Record<string, string> = {
  xmlhttprequest: 'XHR', fetch: 'Fetch', beacon: 'Ping', ping: 'Ping', document: 'Document', iframe: 'Document', frame: 'Document',
  navigation: 'Document', script: 'Script', style: 'Stylesheet', css: 'Stylesheet', image: 'Image', img: 'Image', font: 'Font',
  audio: 'Media', video: 'Media', track: 'Media', manifest: 'Manifest',
};
const typeOf = (r: P) => TYPE[String(r?.initiatorType ?? '')] ?? TYPE[String(r?.destination ?? '')] ?? 'Other';

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const text = (v: P) => (v?.type === 'base64' ? Buffer.from(String(v.value ?? ''), 'base64').toString('utf8') : String(v?.value ?? ''));

// [{name, value:{type,value}}] -> record, repeats joined with ", "
export function headerRecord(list: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(list)) return out;
  for (const h of list) {
    if (typeof h?.name !== 'string') continue;
    const v = text(h.value);
    out[h.name] = h.name in out ? `${out[h.name]}, ${v}` : v;
  }
  return out;
}

function timing(t: P, start: number) {
  const rt = num(t?.requestTime), rs = num(t?.requestStart), rp = num(t?.responseStart);
  if (!rt || !rs || !rp) return undefined;
  return { requestTime: start, sendStart: rs - rt, sendEnd: rs - rt, receiveHeadersEnd: rp - rt };
}

export function createBidiNetLog(max = NET_MAX): NetLog {
  let list: NetEntry[] = [];
  let byId = new Map<string, NetEntry>();
  let counts = new Map<NetEntry, number>(); // redirectCount an entry was created at
  let counter = 0;

  const secs = (p: P) => (num(p?.timestamp) ?? 0) / 1000;
  // The entry for this event, or undefined for stale events of an earlier redirect hop.
  const live = (p: P) => {
    const e = byId.get(String(p?.request?.request));
    return e && (num(p?.redirectCount) ?? 0) >= (counts.get(e) ?? 0) ? e : undefined;
  };
  const fill = (e: NetEntry, p: P) => {
    const r = p.response;
    if (!r || typeof r !== 'object') return;
    e.status = num(r.status);
    e.statusText = typeof r.statusText === 'string' ? r.statusText : undefined;
    e.mimeType = typeof r.mimeType === 'string' ? r.mimeType : undefined;
    e.resHeaders = headerRecord(r.headers);
    e.protocol = typeof r.protocol === 'string' ? r.protocol : undefined;
    e.timing = timing(p.request?.timings, e.start) ?? e.timing;
  };

  const handlers: Record<string, (p: P) => void> = {
    'network.beforeRequestSent'(p) {
      const q = p.request;
      if (!q || typeof q.request !== 'string') return;
      const prev = byId.get(q.request);
      const count = num(p.redirectCount) ?? 0;
      if (prev && count <= (counts.get(prev) ?? 0)) return; // duplicate
      const entry: NetEntry = {
        n: ++counter, requestId: q.request, method: String(q.method ?? 'GET'), url: String(q.url ?? ''), type: typeOf(q),
        reqHeaders: headerRecord(q.headers), hasPostData: (num(q.bodySize) ?? 0) > 0, wallTime: secs(p), start: secs(p),
      };
      list.push(entry);
      byId.set(q.request, entry);
      counts.set(entry, count);
      while (list.length > max) {
        const old = list.shift()!;
        counts.delete(old);
        if (byId.get(old.requestId) === old) byId.delete(old.requestId);
      }
      if (prev) ((prev.end = secs(p)), (prev.redirectTo = entry.n));
    },
    'network.responseStarted'(p) {
      const e = live(p);
      if (e) fill(e, p);
    },
    'network.responseCompleted'(p) {
      const e = live(p);
      if (!e) return;
      fill(e, p);
      e.end = secs(p);
      e.size = num(p.response?.bodySize) ?? num(p.response?.bytesReceived);
    },
    'network.fetchError'(p) {
      const e = live(p);
      if (e) ((e.end = secs(p)), (e.error = String(p.errorText ?? 'fetch error')));
    },
  };

  return {
    handle: (method, params) => {
      try { handlers[method]?.(params ?? {}); } catch {} // malformed event: drop it
    },
    entries: () => list.slice(),
    get: (n) => list.find((e) => e.n === n),
    frames: () => [], // BiDi has no WebSocket frames
    clear() {
      list = [];
      byId = new Map();
      counts = new Map();
    },
  };
}
