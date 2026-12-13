import { buildHar, type HarBody } from '../shared/har.ts';
import { formatConsoleEntry } from '../shared/consolelog.ts';
import { formatDetail, isApi, netJson, netLines, type NetEntry } from '../shared/netlog.ts';
import { EVAL_RESULT_CAP, type CDP_OPS, type ExtensionRequest } from '../shared/protocol.ts';
import type { Gecko, Located, Tab } from './session.ts';

const HAR_BODY_BUDGET = 20_000_000; // total body chars in one HAR, keeps the native message small
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const TEXTY = /text|json|xml|javascript|html|x-www-form|svg/i;
export const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const GONE = /no such network data|no such request|not found/i;

type Req = Extract<ExtensionRequest, { op: (typeof CDP_OPS)[number] }>;
type Data = { body: string; base64Encoded: boolean };

export async function getData(g: Gecko, s: Tab, requestId: string, dataType: 'response' | 'request'): Promise<Data | null> {
  if (!s.collector) return null;
  try {
    const r = await g.send('network.getData', { dataType, request: requestId, collector: s.collector });
    const b = r?.bytes;
    return b && typeof b.value === 'string' ? { body: b.value, base64Encoded: b.type === 'base64' } : null;
  } catch (e) {
    if (GONE.test(errMsg(e))) return null;
    throw e;
  }
}
const hasResponse = (e: NetEntry) => !e.error && (e.status !== undefined || e.end !== undefined);

export async function handleWatch(g: Gecko, req: Req, loc: Located): Promise<unknown> {
  const { tabId } = loc;
  if (req.op === 'watch') {
    return g.withTab(loc, async (s) => {
      await g.startWatch(s);
      if (req.reload) await g.send('browsingContext.reload', { context: s.context, wait: 'none' });
      return { tabId, watching: true };
    });
  }
  if (req.op === 'unwatch') {
    await g.detach(tabId);
    return { tabId, watching: false };
  }
  const s = g.tabs.get(tabId);
  if (!s?.watching) throw new Error(`tab ${tabId} is not watched: run "da watch ${tabId}" first`);
  return g.withTab(loc, async () => {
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
          const r = await getData(g, s, e.requestId, 'request');
          if (r) view.postData = r.base64Encoded ? decode(r.body) : r.body;
        } catch {}
      }
      let body: string | undefined;
      if (hasResponse(e)) {
        const r = e.redirectTo ? null : await getData(g, s, e.requestId, 'response').catch((err) => ({ err: errMsg(err) }));
        if (!r) body = '(body no longer available)';
        else if ('err' in r) body = `(body unavailable: ${r.err})`;
        else if (!r.base64Encoded) body = r.body;
        else if (TEXTY.test(e.mimeType ?? '')) body = decode(r.body);
        else body = `(binary ${e.mimeType ?? 'data'}, ${r.body.length} base64 chars omitted)`;
      }
      return formatDetail(view, { raw: req.raw, body });
    }
    // har
    const entries = s.net.entries();
    const bodies = new Map<number, HarBody>();
    let budget = HAR_BODY_BUDGET;
    for (const e of entries) {
      if (!isApi(e) || e.status === undefined || e.redirectTo || budget <= 0) continue;
      try {
        const r = await getData(g, s, e.requestId, 'response');
        if (!r) continue;
        if (r.base64Encoded && r.body.length > EVAL_RESULT_CAP) continue; // truncating base64 would corrupt it
        const text = r.base64Encoded ? r.body : r.body.slice(0, EVAL_RESULT_CAP);
        budget -= text.length;
        bodies.set(e.n, { text, base64Encoded: r.base64Encoded });
      } catch {} // skip failures
    }
    return buildHar(entries, { raw: req.raw, bodies });
  });
}
