import { formatAx } from '../../shared/ax.ts';
import type { AXNode } from '../../shared/ax.ts';
import { formatCoverage } from '../../shared/coverage.ts';
import { EVAL_RESULT_CAP } from '../../shared/protocol.ts';
import type { ExtensionRequest } from '../../shared/protocol.ts';
import { withSession } from './cdp.ts';
import type { CdpSession } from './cdp.ts';

export const INSPECT_OPS = ['inspect', 'listeners', 'ax', 'sources', 'source', 'coverage', 'shot'] as const;
type Req = Extract<ExtensionRequest, { op: (typeof INSPECT_OPS)[number] }>;

type Script = { id: string; url: string; length?: number; endLine: number; sourceMapURL?: string };
const cap = (s: string) => (s.length > EVAL_RESULT_CAP ? `${s.slice(0, EVAL_RESULT_CAP)}\n… truncated` : s);

async function evaluate(s: CdpSession, expression: string): Promise<any> {
  const r = await s.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

// Debugger.enable replays scriptParsed for existing scripts; the hook is removed and the Debugger disabled right after.
async function withDebugger<T>(s: CdpSession, fn: (scripts: Script[]) => Promise<T>): Promise<T> {
  const scripts: Script[] = [];
  const stop = s.listen((m, p) => {
    if (m === 'Debugger.paused') void s.send('Debugger.resume').catch(() => {}); // never leave the user's tab frozen
    if (m === 'Debugger.scriptParsed') scripts.push({ id: p.scriptId, url: p.url, length: p.length, endLine: p.endLine, sourceMapURL: p.sourceMapURL });
  });
  try {
    await s.send('Debugger.enable');
    await s.send('Debugger.setSkipAllPauses', { skip: true }); // ignores `debugger;` statements and pause-on-exception
  } catch (e) {
    stop();
    await s.send('Debugger.disable').catch(() => {});
    throw e;
  }
  stop();
  try {
    return await fn(scripts);
  } finally {
    await s.send('Debugger.disable').catch(() => {});
  }
}

const PAGE_INFO = `(async () => {
  const keys = (st) => { try { return Object.keys(st); } catch { return null; } };
  const res = {};
  for (const e of performance.getEntriesByType('resource')) res[e.initiatorType || 'other'] = (res[e.initiatorType || 'other'] || 0) + 1;
  let sw = [];
  try { sw = (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope); } catch {}
  let mcp = null;
  try {
    const mc = navigator.modelContext;
    if (mc) {
      const t = typeof mc.listTools === 'function' ? await mc.listTools() : mc.tools;
      mcp = Array.from(t || []).map((x) => (x && x.name) || String(x));
    }
  } catch {}
  return { url: location.href, title: document.title, local: keys(localStorage), session: keys(sessionStorage), res, sw, mcp };
})()`;

function frameUrls(t: any): string[] {
  return [t.frame.url, ...(t.childFrames ?? []).flatMap(frameUrls)];
}
const keyList = (name: string, k: string[] | null) => `${name}: ${k === null ? '(blocked)' : `${k.length}${k.length ? ` ${k.slice(0, 100).join(', ')}${k.length > 100 ? ', …' : ''}` : ''}`}`;

async function inspect(s: CdpSession): Promise<string> {
  const info = await evaluate(s, PAGE_INFO);
  const { frameTree } = await s.send('Page.getFrameTree');
  const urls = frameUrls(frameTree);
  const { cookies } = await s.send('Network.getCookies', { urls: [...new Set(urls)].filter((u) => /^https?:/.test(u)) });
  const nScripts = await withDebugger(s, async (sc) => sc.length);
  const out = [
    `url: ${info.url}`,
    `title: ${info.title}`,
    `frames: ${urls.length}`,
    `scripts: ${nScripts}`,
    keyList('localStorage', info.local),
    keyList('sessionStorage', info.session),
    `cookies: ${cookies.length}`,
    ...cookies.slice(0, 100).map((c: any) => `  ${c.name}  ${c.domain}${c.httpOnly ? '  httpOnly' : ''}`),
    `serviceWorkers: ${info.sw.length ? info.sw.join(', ') : 0}`,
    `resources: ${Object.entries(info.res).map(([k, v]) => `${k} ${v}`).join(', ') || 0}`,
  ];
  if (info.mcp) out.push(`webmcp tools: ${info.mcp.length ? info.mcp.join(', ') : 0}`);
  return out.join('\n');
}

async function nodeOf(s: CdpSession, selector: string): Promise<number> {
  const { root } = await s.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await s.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`no element matches ${selector}`);
  return nodeId;
}

const GROUP = 'da-listeners';
const DESCRIBE = `function(){return this===window?'window':this.nodeName?this.nodeName.toLowerCase()+(this.id?'#'+this.id:''):String(this)}`;
const ANCESTORS = `function(){const a=[];let n=this.parentNode;while(n){a.push(n);n=n.parentNode}a.push(window);return a}`;

async function listeners(s: CdpSession, selector: string, ancestors?: boolean): Promise<string> {
  try {
    return await withDebugger(s, async (scripts) => {
      const urls = new Map(scripts.map((x) => [x.id, x.url || '(inline)']));
      const { object } = await s.send('DOM.resolveNode', { nodeId: await nodeOf(s, selector), objectGroup: GROUP });
      const targets: string[] = [object.objectId];
      if (ancestors) {
        const arr = await s.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: ANCESTORS, objectGroup: GROUP });
        const props = await s.send('Runtime.getProperties', { objectId: arr.result.objectId, ownProperties: true });
        for (const p of props.result) if (/^\d+$/.test(p.name) && p.value?.objectId) targets.push(p.value.objectId);
      }
      const lines: string[] = [];
      for (const objectId of targets) {
        const name = (await s.send('Runtime.callFunctionOn', { objectId, functionDeclaration: DESCRIBE, returnByValue: true })).result.value;
        const { listeners: ls } = await s.send('DOMDebugger.getEventListeners', { objectId });
        for (const l of ls) {
          let preview = '';
          if (l.handler?.objectId) {
            const r = await s.send('Runtime.callFunctionOn', { objectId: l.handler.objectId, functionDeclaration: 'function(){return String(this).slice(0,300)}', returnByValue: true }).catch(() => null);
            preview = String(r?.result.value ?? '').replace(/\s+/g, ' ');
          }
          const flags = [l.useCapture && 'capture', l.passive && 'passive', l.once && 'once'].filter(Boolean).join(',');
          lines.push(`${name}  ${l.type}${flags ? ` [${flags}]` : ''}  ${urls.get(l.scriptId) ?? `(script ${l.scriptId})`}:${l.lineNumber + 1}:${l.columnNumber + 1}  ${preview}`);
        }
      }
      return lines.join('\n') || '(no listeners)';
    });
  } finally {
    await s.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {});
  }
}

async function ax(s: CdpSession, selector?: string): Promise<string> {
  await s.send('Accessibility.enable');
  try {
    let backendNodeId: number | undefined;
    if (selector) backendNodeId = (await s.send('DOM.describeNode', { nodeId: await nodeOf(s, selector) })).node.backendNodeId;
    const { nodes } = await s.send<{ nodes: (AXNode & { backendDOMNodeId?: number })[] }>('Accessibility.getFullAXTree');
    const rootId = backendNodeId === undefined ? undefined : nodes.find((n) => n.backendDOMNodeId === backendNodeId)?.nodeId;
    if (backendNodeId !== undefined && !rootId) throw new Error(`no accessibility node for ${selector}`);
    return formatAx(nodes, { rootId }) || '(empty)';
  } finally {
    await s.send('Accessibility.disable').catch(() => {});
  }
}

const sourceLine = (sc: Script) => `${sc.id}  ${sc.url || '(inline)'}  ${sc.length ?? `${sc.endLine + 1} lines`}${sc.sourceMapURL ? `  map ${sc.sourceMapURL}` : ''}`;

function grepSource(src: string, re: RegExp): string {
  const lines = src.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < 50; i++) {
    const l = lines[i]!;
    if (l.length <= 400) {
      if (re.test(l)) out.push(`${i + 1}: ${l}`);
    } else {
      // minified: a window around each hit, not the whole line
      for (const m of l.matchAll(new RegExp(re.source, re.flags.replace('g', '') + 'g'))) {
        out.push(`${i + 1}:${m.index! + 1}: ${l.slice(Math.max(0, m.index! - 150), m.index! + m[0].length + 150)}`);
        if (out.length >= 50) break;
      }
    }
  }
  return out.join('\n') || '(no matches)';
}

async function source(s: CdpSession, query: string, grep?: string, range?: string): Promise<string> {
  return withDebugger(s, async (scripts) => {
    const hits = scripts.filter((x) => x.id === query);
    if (!hits.length) hits.push(...scripts.filter((x) => x.url.includes(query)));
    if (!hits.length) throw new Error(`no script matches "${query}" (run "da sources")`);
    if (hits.length > 1 && !hits.every((h) => h.url === hits[0]!.url)) throw new Error(`"${query}" is ambiguous:\n${hits.slice(0, 20).map(sourceLine).join('\n')}`);
    const { scriptSource } = await s.send('Debugger.getScriptSource', { scriptId: hits[0]!.id });
    if (grep) return cap(grepSource(scriptSource, new RegExp(grep)));
    const lines: string[] = scriptSource.split('\n');
    const m = range ? /^(\d+):(\d+)$/.exec(range) : null;
    if (range && !m) throw new Error('--lines must look like a:b');
    const [a, b] = m ? [Number(m[1]), Number(m[2])] : [1, 200];
    return cap(lines.slice(Math.max(0, a - 1), b).map((l, i) => `${a + i}: ${l}`).join('\n'));
  });
}

// chrome.debugger does not expose the Profiler domain, so "what ran" is measured with breakpoints at
// function starts: each pause is resumed at once, hit locations are counted, a hot one is removed after HIT_CAP.
const HIT_CAP = 20;
const MAX_BREAKPOINTS = 2000;
const COV_SCRIPTS = 80;

async function coverage(s: CdpSession, action: 'start' | 'stop'): Promise<string> {
  if (action === 'start') {
    if (s.cov) throw new Error('coverage is already running: run "da coverage stop" first');
    const scripts: (Script & { endColumn?: number })[] = [];
    const hits: NonNullable<CdpSession['cov']>['hits'] = new Map();
    const bps = new Map<string, string>(); // breakpointId -> hit key
    const stopListen = s.listen((m, p) => {
      if (m === 'Debugger.scriptParsed') scripts.push({ id: p.scriptId, url: p.url, length: p.length, endLine: p.endLine, endColumn: p.endColumn });
      if (m !== 'Debugger.paused') return;
      for (const id of p.hitBreakpoints ?? []) {
        const f = p.callFrames[0];
        const key = bps.get(id) ?? `${f.location.scriptId}:${f.location.lineNumber}`;
        const h = hits.get(key) ?? { name: f.functionName, scriptId: f.location.scriptId, line: f.location.lineNumber + 1, n: 0 };
        hits.set(key, h);
        if (++h.n >= HIT_CAP) void s.send('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => {});
      }
      void s.send('Debugger.resume').catch(() => {}); // never leave the user's tab frozen (also covers `debugger;`)
    });
    const urls = new Map<string, string>();
    try {
      await s.send('Debugger.enable');
      await s.send('Debugger.setSkipAllPauses', { skip: false });
      let left = MAX_BREAKPOINTS;
      for (const sc of scripts.filter((x) => /^https?:/.test(x.url)).slice(0, COV_SCRIPTS)) {
        if (left <= 0) break;
        urls.set(sc.id, sc.url);
        const { locations } = await s.send('Debugger.getPossibleBreakpoints', {
          start: { scriptId: sc.id, lineNumber: 0, columnNumber: 0 },
          end: { scriptId: sc.id, lineNumber: sc.endLine, columnNumber: sc.endColumn ?? 0 },
          restrictToFunctionStart: true,
        });
        for (const loc of locations.slice(0, left)) {
          const r = await s.send('Debugger.setBreakpoint', { location: loc }).catch(() => null);
          if (r) bps.set(r.breakpointId, `${loc.scriptId}:${loc.lineNumber}`);
          left--;
        }
      }
    } catch (e) {
      stopListen();
      await s.send('Debugger.disable').catch(() => {});
      throw e;
    }
    s.cov = { stop: stopListen, hits, urls };
    s.covering = true;
    return `coverage started (${bps.size} function breakpoints)`;
  }
  const c = s.cov;
  if (!c) throw new Error('coverage is not running: run "da coverage start" first');
  s.cov = undefined;
  s.covering = false;
  c.stop();
  await s.send('Debugger.disable').catch(() => {});
  const byScript = new Map<string, { functionName: string; ranges: { startOffset: number; endOffset: number; count: number }[] }[]>();
  for (const h of c.hits.values()) {
    const l = byScript.get(h.scriptId) ?? [];
    byScript.set(h.scriptId, l);
    l.push({ functionName: h.name, ranges: [{ startOffset: h.line, endOffset: h.line, count: h.n }] }); // the offset slot carries the line
  }
  const result = [...byScript].map(([scriptId, functions]) => ({ scriptId, url: c.urls.get(scriptId) ?? '', functions }));
  return cap(formatCoverage(result, {}, { offsetToLine: (_id, off) => off })) || '(no functions ran)';
}

export async function handleInspect(req: Req, tab: chrome.tabs.Tab): Promise<unknown> {
  const tabId = tab.id!;
  if (req.op === 'shot') {
    try {
      const { data } = await withSession(tabId, (s) => s.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }));
      return `data:image/png;base64,${data}`;
    } catch {
      if (!tab.active) throw new Error(`could not capture tab ${tabId} in the background and it is not the active tab of its window (ask the user to switch to it)`);
      return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    }
  }
  return withSession(tabId, (s) => {
    switch (req.op) {
      case 'inspect': return inspect(s);
      case 'listeners': return listeners(s, req.selector, req.ancestors);
      case 'ax': return ax(s, req.selector);
      case 'sources': return withDebugger(s, async (sc) => cap(sc.map(sourceLine).join('\n') || '(no scripts)'));
      case 'source': return source(s, req.query, req.grep, req.lines);
      default: return coverage(s, req.action);
    }
  });
}
