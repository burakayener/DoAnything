import { keyEvents } from '../../shared/keys.ts';
import { REQUEST_TIMEOUT_MS } from '../../shared/protocol.ts';
import type { ExtensionRequest } from '../../shared/protocol.ts';
import { withSession } from './cdp.ts';
import type { CdpSession } from './cdp.ts';

export const ACTION_OPS = ['click', 'type', 'key', 'nav', 'wait'] as const;
type Req = Extract<ExtensionRequest, { op: (typeof ACTION_OPS)[number] }>;

const NAV_TIMEOUT_MS = REQUEST_TIMEOUT_MS - 2500;
const WAIT_DEFAULT_MS = 5000;
const GROUP = 'da-actions';

async function evaluate(s: CdpSession, expression: string): Promise<any> {
  const r = await s.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function nodeOf(s: CdpSession, selector: string): Promise<number> {
  const { root } = await s.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await s.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`no element matches ${selector}`);
  return nodeId;
}

// Background tabs may report themselves unfocused; emulate focus for the action and restore after.
async function focused<T>(s: CdpSession, fn: () => Promise<T>): Promise<T> {
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  try {
    return await fn();
  } finally {
    await s.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
  }
}

// Returns '' when the point hits the element (or a descendant, through shadow roots too), else a description of what covers it.
const HIT = `function(x,y){const e=document.elementFromPoint(x,y);if(!e)return 'nothing (point is outside the viewport)';
for(let n=e;n;n=n.parentNode||n.host)if(n===this)return '';
return e.nodeName.toLowerCase()+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\\s+/).join('.'):'')}`;

async function click(s: CdpSession, selector: string): Promise<string> {
  try {
    const nodeId = await nodeOf(s, selector);
    await s.send('DOM.scrollIntoViewIfNeeded', { nodeId }).catch(() => {}); // fails for nodes without a box; reported below
    const { quads } = await s.send<{ quads: number[][] }>('DOM.getContentQuads', { nodeId }).catch(() => ({ quads: [] as number[][] }));
    const q = quads.find((x) => x.length === 8);
    if (!q) throw new Error(`${selector} has no box (hidden, display:none or detached)`);
    const x = (q[0]! + q[2]! + q[4]! + q[6]!) / 4;
    const y = (q[1]! + q[3]! + q[5]! + q[7]!) / 4;
    const { object } = await s.send('DOM.resolveNode', { nodeId, objectGroup: GROUP });
    const hit = (await s.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: HIT, arguments: [{ value: x }, { value: y }], returnByValue: true })).result.value;
    if (hit) throw new Error(`${selector} is covered at (${Math.round(x)},${Math.round(y)}) by ${hit}`);
    await focused(s, async () => {
      const m = { x, y, button: 'left', buttons: 1, clickCount: 1 };
      await s.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await s.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...m });
      await s.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...m, buttons: 0 });
    });
    return `clicked ${selector} at (${Math.round(x)},${Math.round(y)})`;
  } finally {
    await s.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {});
  }
}

async function type(s: CdpSession, selector: string, text: string): Promise<unknown> {
  try {
    const nodeId = await nodeOf(s, selector);
    await focused(s, async () => {
      await s.send('DOM.focus', { nodeId });
      await s.send('Input.insertText', { text });
    });
    const { object } = await s.send('DOM.resolveNode', { nodeId, objectGroup: GROUP });
    const r = await s.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function(){return typeof this.value==="string"?this.value:null}', returnByValue: true });
    return r.result.value ?? `typed ${text.length} chars`;
  } finally {
    await s.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {});
  }
}

async function key(s: CdpSession, name: string): Promise<string> {
  const events = keyEvents(name); // validates before touching the page
  await focused(s, async () => {
    for (const e of events) await s.send('Input.dispatchKeyEvent', e);
  });
  return `pressed ${name}`;
}

async function nav(s: CdpSession, url: string): Promise<{ url: string; title: string }> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`invalid URL: ${url}`);
  }
  if (url !== 'about:blank' && u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) URLs and about:blank are allowed');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  await s.send('Page.enable');
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      stop = s.listen((m) => m === 'Page.loadEventFired' && resolve());
      timer = setTimeout(() => reject(new Error('timeout: the page did not finish loading')), NAV_TIMEOUT_MS);
    });
    loaded.catch(() => {}); // avoid an unhandled rejection when we bail out early
    const r = await s.send('Page.navigate', { url });
    if (r.errorText) throw new Error(`navigation failed: ${r.errorText}`);
    if (r.loaderId) await loaded; // no loaderId = same-document navigation, no load event
    return await evaluate(s, '({url:location.href,title:document.title})');
  } finally {
    clearTimeout(timer);
    stop?.();
    await s.send('Page.disable').catch(() => {});
  }
}

async function wait(s: CdpSession, selector: string, ms?: number): Promise<{ found: boolean; ms: number }> {
  const limit = Math.min(Math.max(Number(ms) || WAIT_DEFAULT_MS, 1), NAV_TIMEOUT_MS);
  const sel = JSON.stringify(selector);
  return evaluate(s, `new Promise((resolve, reject) => {
    const t0 = performance.now();
    let obs, timer;
    const done = (found) => { clearTimeout(timer); obs && obs.disconnect(); resolve({ found, ms: Math.round(performance.now() - t0) }); };
    try {
      if (document.querySelector(${sel})) return done(true);
      obs = new MutationObserver(() => { try { if (document.querySelector(${sel})) done(true); } catch (e) { obs.disconnect(); clearTimeout(timer); reject(e); } });
      obs.observe(document, { childList: true, subtree: true, attributes: true });
      timer = setTimeout(() => done(false), ${limit});
    } catch (e) { reject(e); }
  })`);
}

export async function handleActions(req: Req, tabId: number): Promise<unknown> {
  return withSession(tabId, (s) => {
    switch (req.op) {
      case 'click': return click(s, req.selector);
      case 'type': return type(s, req.selector, req.text);
      case 'key': return key(s, req.key);
      case 'nav': return nav(s, req.url);
      default: return wait(s, req.selector, req.ms);
    }
  });
}
