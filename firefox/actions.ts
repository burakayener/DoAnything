import { HIT, waitExpression } from '../shared/page.ts';
import { REQUEST_TIMEOUT_MS, type ACTION_OPS, type ExtensionRequest } from '../shared/protocol.ts';
import { keyActions } from './keys.ts';
import type { Gecko, Located } from './session.ts';

type Req = Extract<ExtensionRequest, { op: (typeof ACTION_OPS)[number] }>;

const NAV_TIMEOUT_MS = REQUEST_TIMEOUT_MS - 2500;
const WAIT_DEFAULT_MS = 5000;
const RECT = `function(){this.scrollIntoView({block:'center',inline:'center'});const r=this.getBoundingClientRect();return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height})}`;
// 0.5: insertText needs the caret at the end of a contenteditable.
const TYPE = `function(t){this.focus();if(this.isContentEditable){const r=document.createRange();r.selectNodeContents(this);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r)}document.execCommand('insertText',false,t);return typeof this.value==='string'?this.value:null}`;

function unwrap(r: any): any {
  if (r?.type === 'exception') throw new Error(r.exceptionDetails?.exception?.value ?? r.exceptionDetails?.text ?? 'script error');
  return r?.result?.value;
}

async function node(g: Gecko, context: string, selector: string): Promise<{ sharedId: string }> {
  const r = await g.send('browsingContext.locateNodes', { context, locator: { type: 'css', value: selector }, maxNodeCount: 1 });
  const sharedId = r?.nodes?.[0]?.sharedId;
  if (!sharedId) throw new Error(`no element matches ${selector}`);
  return { sharedId };
}

const call = (g: Gecko, context: string, ref: { sharedId: string }, functionDeclaration: string, args: object[] = []) =>
  g.send('script.callFunction', { functionDeclaration, target: { context }, this: ref, arguments: args, awaitPromise: false, resultOwnership: 'none' }).then(unwrap);

async function click(g: Gecko, context: string, selector: string): Promise<string> {
  const ref = await node(g, context, selector);
  const { x, y, w, h } = JSON.parse(await call(g, context, ref, RECT));
  if (!(w > 0 && h > 0)) throw new Error(`${selector} has no box (hidden, display:none or detached)`);
  const hit = await call(g, context, ref, HIT, [{ type: 'number', value: x }, { type: 'number', value: y }]);
  if (hit) throw new Error(`${selector} is covered at (${Math.round(x)},${Math.round(y)}) by ${hit}`);
  const pointer = { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
    { type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport' },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
  ] };
  try {
    await g.send('input.performActions', { context, actions: [pointer] });
  } finally {
    await g.send('input.releaseActions', { context }).catch(() => {});
  }
  return `clicked ${selector} at (${Math.round(x)},${Math.round(y)})`;
}

async function type(g: Gecko, context: string, selector: string, text: string): Promise<unknown> {
  const ref = await node(g, context, selector);
  const v = await call(g, context, ref, TYPE, [{ type: 'string', value: text }]);
  return v ?? `typed ${text.length} chars`;
}

async function key(g: Gecko, context: string, name: string): Promise<string> {
  const actions = keyActions(name); // validates before touching the page
  try {
    await g.send('input.performActions', { context, actions: [{ type: 'key', id: 'kbd', actions }] });
  } finally {
    await g.send('input.releaseActions', { context }).catch(() => {});
  }
  return `pressed ${name}`;
}

const evaluate = (g: Gecko, context: string, expression: string) =>
  g.send('script.evaluate', { expression, target: { context }, awaitPromise: true, resultOwnership: 'none' }).then(unwrap);

async function nav(g: Gecko, context: string, url: string): Promise<{ url: string; title: string }> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`invalid URL: ${url}`);
  }
  if (url !== 'about:blank' && u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) URLs and about:blank are allowed');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('timeout: the page did not finish loading')), NAV_TIMEOUT_MS)));
  try {
    const go = g.send('browsingContext.navigate', { context, url, wait: 'complete' }).catch((e) => {
      throw /^timeout/.test(String(e?.message)) ? e : new Error(`navigation failed: ${e?.message ?? e}`);
    });
    go.catch(() => {}); // no unhandled rejection when the timeout wins
    await Promise.race([go, timeout]);
  } finally {
    clearTimeout(timer);
  }
  return JSON.parse(await evaluate(g, context, 'JSON.stringify({url:location.href,title:document.title})'));
}

async function wait(g: Gecko, context: string, selector: string, ms?: number): Promise<{ found: boolean; ms: number }> {
  const limit = Math.min(Math.max(Number(ms) || WAIT_DEFAULT_MS, 1), NAV_TIMEOUT_MS);
  return JSON.parse(await evaluate(g, context, `${waitExpression(selector, limit)}.then((r) => JSON.stringify(r))`));
}

export function handleActions(g: Gecko, req: Req, loc: Located): Promise<unknown> {
  return g.withTab(loc, ({ context }) => {
    switch (req.op) {
      case 'click': return click(g, context, req.selector);
      case 'type': return type(g, context, req.selector, req.text);
      case 'key': return key(g, context, req.key);
      case 'nav': return nav(g, context, req.url);
      default: return wait(g, context, req.selector, req.ms);
    }
  });
}
