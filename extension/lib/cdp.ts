import { buildHar } from '../../shared/har.ts';
import type { HarBody } from '../../shared/har.ts';
import { createConsoleLog, formatConsoleEntry } from '../../shared/consolelog.ts';
import { createNetLog, formatDetail, isApi, netJson, netLines } from '../../shared/netlog.ts';
import { EVAL_RESULT_CAP } from '../../shared/protocol.ts';
import type { ExtensionRequest } from '../../shared/protocol.ts';

const CDP_TIMEOUT_MS = 8000;
const ONE_SHOT_MS = 2 * 60_000;
const WATCH_MS = 15 * 60_000;
const HAR_BODY_BUDGET = 20_000_000; // total body chars in one HAR, keeps the native message small
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type CdpSession = {
  tabId: number;
  watching: boolean;
  covering?: boolean; // coverage running: keep the session as long as a watch
  cov?: { stop(): void; hits: Map<string, { name: string; scriptId: string; line: number; n: number }>; urls: Map<string, string> };
  listeners: Set<(method: string, params: any) => void>; // temporary hooks for one-shot calls
  listen(fn: (method: string, params: any) => void): () => void; // returns the remover
  net: ReturnType<typeof createNetLog>;
  con: ReturnType<typeof createConsoleLog>;
  timer?: ReturnType<typeof setTimeout>;
  send<T = any>(method: string, params?: object): Promise<T>;
};

const sessions = new Map<number, CdpSession>(); // bounded by open tabs; entries removed on every detach
const attaching = new Map<number, Promise<CdpSession>>();

function attachError(e: unknown): Error {
  const m = errMsg(e);
  if (/chrome:\/\/|chrome-extension:\/\/|Cannot access|devtools:\/\//i.test(m)) return new Error(`cannot inspect this page (chrome:// and extension pages are not debuggable): ${m}`);
  if (/Another debugger/i.test(m)) return new Error('another debugger (DevTools or an extension) is already attached to this tab; close it first');
  if (/No tab with given id|No target/i.test(m)) return new Error('tab is gone or not debuggable');
  return new Error(`cannot attach debugger: ${m}`);
}

// shortcut: test-only. chrome.storage.local `cdpIdleOverride` = { oneShotMs, watchMs } shortens idle detach for e2e.
async function idleMs(watching: boolean): Promise<number> {
  try {
    const o = (await chrome.storage.local.get('cdpIdleOverride')).cdpIdleOverride as { oneShotMs?: number; watchMs?: number } | undefined;
    const v = watching ? o?.watchMs : o?.oneShotMs;
    if (typeof v === 'number' && v > 0) return v;
  } catch {}
  return watching ? WATCH_MS : ONE_SHOT_MS;
}

async function touch(s: CdpSession): Promise<void> {
  clearTimeout(s.timer);
  const ms = await idleMs(s.watching || !!s.covering);
  if (sessions.get(s.tabId) !== s) return; // detached meanwhile
  clearTimeout(s.timer);
  s.timer = setTimeout(() => void detach(s.tabId), ms);
}

// Drops timer, buffers and map entry; the debugger is detached unless Chrome already did it.
export async function detach(tabId: number, alreadyDetached = false): Promise<void> {
  const s = sessions.get(tabId);
  if (!s) return;
  sessions.delete(tabId);
  clearTimeout(s.timer);
  s.watching = false;
  s.listeners.clear();
  s.net.clear();
  s.con.clear();
  if (!alreadyDetached) await chrome.debugger.detach({ tabId }).catch(() => {});
}

function make(tabId: number): CdpSession {
  return {
    tabId, watching: false, net: createNetLog(), con: createConsoleLog(), listeners: new Set(),
    listen(fn) {
      this.listeners.add(fn);
      return () => void this.listeners.delete(fn);
    },
    send(method, params) {
      let t: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error(`CDP ${method} timed out`)), CDP_TIMEOUT_MS)));
      return Promise.race([chrome.debugger.sendCommand({ tabId }, method, params) as Promise<any>, timeout]).finally(() => clearTimeout(t));
    },
  };
}

async function getSession(tabId: number): Promise<CdpSession> {
  const have = sessions.get(tabId);
  if (have) return have;
  let p = attaching.get(tabId);
  if (!p) {
    p = (async () => {
      try {
        await chrome.debugger.attach({ tabId }, '1.3');
      } catch (e) {
        // A restarted worker loses its map while Chrome keeps the attach: reclaim our own stale one.
        if (!/already attached/i.test(errMsg(e))) throw attachError(e);
        await chrome.debugger.detach({ tabId }).catch(() => {});
        await chrome.debugger.attach({ tabId }, '1.3').catch((e2) => {
          throw attachError(e2);
        });
      }
      const s = make(tabId);
      sessions.set(tabId, s);
      return s;
    })().finally(() => attaching.delete(tabId));
    attaching.set(tabId, p);
  }
  return p;
}

// One-shot commands (inspect, actions) reuse an existing attach; idle timer restarts after fn.
export async function withSession<T>(tabId: number, fn: (s: CdpSession) => Promise<T>): Promise<T> {
  const s = await getSession(tabId);
  await touch(s);
  try {
    return await fn(s);
  } finally {
    if (sessions.get(tabId) === s) await touch(s);
  }
}

async function watched(tabId: number): Promise<CdpSession> {
  const s = sessions.get(tabId);
  if (!s?.watching) throw new Error(`tab ${tabId} is not watched: run "da watch ${tabId}" first`);
  await touch(s);
  return s;
}

export function initCdp(): void {
  chrome.debugger.onEvent.addListener((src, method, params) => {
    const s = src.tabId !== undefined ? sessions.get(src.tabId) : undefined;
    if (s) for (const fn of [...s.listeners]) fn(method, params);
    if (!s?.watching) return;
    s.net.handle(method, params);
    s.con.handle(method, params);
  });
  chrome.debugger.onDetach.addListener((src) => void (src.tabId !== undefined && detach(src.tabId, true)));
  chrome.tabs.onRemoved.addListener((tabId) => void detach(tabId));
}

const TEXTY = /text|json|xml|javascript|html|x-www-form|svg/i;
const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const GONE = /No resource with given identifier|No data found|not found/i;

async function responseBody(s: CdpSession, requestId: string): Promise<{ body: string; base64Encoded: boolean } | null> {
  try {
    return await s.send('Network.getResponseBody', { requestId });
  } catch (e) {
    if (GONE.test(errMsg(e))) return null;
    throw e;
  }
}

export const CDP_OPS = ['watch', 'unwatch', 'net', 'req', 'har', 'console'] as const;
type CdpReq = Extract<ExtensionRequest, { op: (typeof CDP_OPS)[number] }>;

export async function handleCdp(req: CdpReq, tabId: number): Promise<unknown> {
  if (req.op === 'watch') {
    return withSession(tabId, async (s) => {
      if (!s.watching) {
        s.watching = true; // before enabling so early events are kept
        try {
          await s.send('Network.enable', { maxTotalBufferSize: 20_000_000, maxResourceBufferSize: 2_000_000 });
          await s.send('Runtime.enable');
          await s.send('Log.enable');
        } catch (e) {
          await detach(tabId);
          throw e;
        }
      }
      if (req.reload) await s.send('Page.reload');
      return { tabId, watching: true };
    });
  }
  if (req.op === 'unwatch') {
    await detach(tabId);
    return { tabId, watching: false };
  }
  const s = await watched(tabId);
  if (req.op === 'net') return req.json ? netJson(s.net.entries(), req) : netLines(s.net.entries(), req);
  if (req.op === 'console') {
    const out = s.con.entries().map(formatConsoleEntry).join('\n');
    if (req.clear) s.con.clear();
    return out;
  }
  if (req.op === 'req') {
    const e = s.net.get(req.n);
    if (!e) throw new Error(`no request #${req.n} in the log (run "da net ${tabId} --all")`);
    const view = { ...e };
    if (e.hasPostData && !e.postData) {
      try {
        view.postData = (await s.send('Network.getRequestPostData', { requestId: e.requestId })).postData;
      } catch {}
    }
    let body: string | undefined;
    if (e.type !== 'WebSocket' && (e.status !== undefined || e.end !== undefined)) {
      const r = await responseBody(s, e.requestId).catch((err) => ({ err: errMsg(err) }));
      if (!r) body = '(body no longer available)';
      else if ('err' in r) body = `(body unavailable: ${r.err})`;
      else if (!r.base64Encoded) body = r.body;
      else if (TEXTY.test(e.mimeType ?? '')) body = decode(r.body);
      else body = `(binary ${e.mimeType ?? 'data'}, ${r.body.length} base64 chars omitted)`;
    }
    return formatDetail(view, { raw: req.raw, body, frames: e.type === 'WebSocket' ? s.net.frames(e.n) : undefined });
  }
  // har
  const entries = s.net.entries();
  const bodies = new Map<number, HarBody>();
  let budget = HAR_BODY_BUDGET;
  for (const e of entries) {
    if (!isApi(e) || e.type === 'WebSocket' || e.status === undefined || budget <= 0) continue;
    try {
      const r = await responseBody(s, e.requestId);
      if (!r) continue;
      if (r.base64Encoded && r.body.length > EVAL_RESULT_CAP) continue; // truncating base64 would corrupt it
      const text = r.base64Encoded ? r.body : r.body.slice(0, EVAL_RESULT_CAP);
      budget -= text.length;
      bodies.set(e.n, { text, base64Encoded: r.base64Encoded });
    } catch {} // skip failures
  }
  return buildHar(entries, { raw: req.raw, bodies });
}
