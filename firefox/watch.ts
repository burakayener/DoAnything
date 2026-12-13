import { consoleText } from '../shared/consolelog.ts';
import { errMsg } from '../shared/error.ts';
import { buildHar, harBodies } from '../shared/har.ts';
import { decodeBase64, describeBody, formatDetail, netJson, netLines, type BodyData, type NetEntry } from '../shared/netlog.ts';
import { type CDP_OPS, type ExtensionRequest } from '../shared/protocol.ts';
import type { Gecko, Located, Tab } from './session.ts';

const GONE = /no such network data|no such request|not found/i;

type Req = Extract<ExtensionRequest, { op: (typeof CDP_OPS)[number] }>;

export async function getData(g: Gecko, s: Tab, requestId: string, dataType: 'response' | 'request'): Promise<BodyData | null> {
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
      return consoleText(s.con, req.clear);
    }
    if (req.op === 'req') {
      const e = s.net.get(req.n);
      if (!e) throw new Error(`no request #${req.n} in the log (run "da net ${tabId} --all")`);
      const view = { ...e };
      if (e.hasPostData && !e.postData) {
        try {
          const r = await getData(g, s, e.requestId, 'request');
          if (r) view.postData = r.base64Encoded ? decodeBase64(r.body) : r.body;
        } catch {}
      }
      let body: string | undefined;
      if (hasResponse(e)) {
        const r = e.redirectTo ? null : await getData(g, s, e.requestId, 'response').catch((err) => ({ err: errMsg(err) }));
        body = describeBody(r, e.mimeType);
      }
      return formatDetail(view, { raw: req.raw, body });
    }
    // har
    const entries = s.net.entries();
    const bodies = await harBodies(entries, (e) => !e.redirectTo, (e) => getData(g, s, e.requestId, 'response'));
    return buildHar(entries, { raw: req.raw, bodies });
  });
}
