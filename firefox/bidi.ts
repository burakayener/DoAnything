import { errMsg } from '../shared/error.ts';

export type Transport = { send(s: string): void; close(): void; onmessage?: (s: string) => void; onclose?: () => void };
export type BidiEvent = { method: string; params: any };
export type Bidi = {
  send(method: string, params?: object, ms?: number): Promise<any>;
  on(fn: (e: BidiEvent) => void): () => void;
  close(): void;
};

export class BidiRefused extends Error {
  constructor(url: string) { super(`connection refused: ${url}`); }
}

export function createBidi(t: Transport): Bidi {
  let id = 0;
  let closed = false;
  const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const subs = new Set<(e: BidiEvent) => void>();
  const failAll = () => {
    closed = true;
    for (const p of pending.values()) { clearTimeout(p.timer); p.no(new Error('BiDi connection closed')); }
    pending.clear();
  };
  t.onclose = failAll;
  t.onmessage = (s) => {
    let m: any;
    try { m = JSON.parse(s); } catch { return; }
    if (m.type === 'event') { for (const f of [...subs]) f(m); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.type === 'success') p.ok(m.result);
    else p.no(new Error(`${m.error}: ${m.message}`));
  };
  return {
    send(method, params = {}, ms = 8000) {
      if (closed) return Promise.reject(new Error('BiDi connection closed'));
      return new Promise((ok, no) => {
        const i = ++id;
        const timer = setTimeout(() => { pending.delete(i); no(new Error(`BiDi ${method} timed out`)); }, ms);
        pending.set(i, { ok, no, timer });
        t.send(JSON.stringify({ id: i, method, params }));
      });
    },
    on(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    close() { t.close(); failAll(); },
  };
}

export function connectBidi(url: string, { timeoutMs = 5000 } = {}): Promise<Bidi> {
  return new Promise((ok, no) => {
    const ws = new WebSocket(url);
    const t: Transport = { send: (s) => ws.send(s), close: () => ws.close() };
    const timer = setTimeout(() => { ws.close(); no(new Error(`BiDi connect timed out: ${url}`)); }, timeoutMs);
    let opened = false;
    ws.onopen = () => { opened = true; clearTimeout(timer); ok(createBidi(t)); };
    ws.onmessage = (m) => t.onmessage?.(String(m.data));
    ws.onclose = () => { clearTimeout(timer); if (opened) t.onclose?.(); else no(new BidiRefused(url)); };
  });
}

export async function newSession(bidi: Bidi) {
  try {
    await bidi.send('session.new', { capabilities: { alwaysMatch: { unhandledPromptBehavior: { default: 'ignore' } } } });
  } catch (e) {
    bidi.close();
    if (/Maximum number of active sessions/i.test(errMsg(e)))
      throw new Error('another automation client (Playwright, Selenium…) controls this browser; close it first');
    throw e;
  }
  let ended = false;
  return {
    bidi,
    async end() {
      if (ended) return;
      ended = true;
      await bidi.send('session.end', {}, 2000).catch(() => {});
      bidi.close();
    },
  };
}

export async function openSession(url: string, app: string) {
  let bidi: Bidi;
  try { bidi = await connectBidi(url); }
  catch (e) {
    if (e instanceof BidiRefused) throw new Error(`${app} is not running with remote control: run "da start"`);
    throw e;
  }
  return newSession(bidi);
}
