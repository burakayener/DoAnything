#!/usr/bin/env node
// End-to-end in a real Chrome for Testing. Run `pnpm build` first. See docs/PLAN.md step 7.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { EXTENSION_ID } from '../shared/constants.ts';

const repo = path.resolve(import.meta.dirname, '..');
const cache = path.join(os.homedir(), '.cache', 'doanything-e2e');
const shots = '/tmp';
const tmp = fs.mkdtempSync('/tmp/da-');
const home = path.join(tmp, 'h');
const udd = path.join(tmp, 'u');
const sock = path.join(home, '.doanything', 'da.sock');
const execP = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, fn: () => Promise<T | false | undefined | null> | T | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v as T;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`timeout waiting for ${what}${last ? `: ${last instanceof Error ? last.message : last}` : ''}`);
}

// ---- minimal CDP over the global WebSocket ----
class Cdp {
  ws: WebSocket;
  n = 0;
  waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      m.error ? w.no(new Error(`${m.error.message}`)) : w.ok(m.result);
    };
  }
  static async open(url: string) {
    const ws = new WebSocket(url);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('ws failed')))));
    return new Cdp(ws);
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.n;
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  async open_(url: string) {
    const { targetId } = await this.send('Target.createTarget', { url });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return { targetId, sessionId, eval: (expression: string) => this.evalIn(sessionId, expression) };
  }
  async evalIn(sessionId: string, expression: string): Promise<any> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
}

// ---- chrome ----
async function chromeBinary(): Promise<string> {
  const find = () => {
    const base = path.join(cache, 'chrome');
    if (!fs.existsSync(base)) return null;
    for (const v of fs.readdirSync(base).sort().reverse())
      for (const p of fs.readdirSync(path.join(base, v))) {
        const bin = path.join(base, v, p, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
        if (fs.existsSync(bin)) return bin;
        const lin = path.join(base, v, p, 'chrome');
        if (fs.existsSync(lin)) return lin;
      }
    return null;
  };
  const found = find();
  if (found) return found;
  await execP('npx', ['-y', '@puppeteer/browsers', 'install', 'chrome@stable', '--path', cache], { timeout: 600000 });
  return find() ?? (() => { throw new Error('Chrome for Testing not found'); })();
}

const results: [string, boolean, string][] = [];
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push([name, true, '']);
    console.log(`PASS ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push([name, false, msg]);
    console.log(`FAIL ${name}\n     ${msg}`);
  }
}
const eq = (a: unknown, b: unknown, what = 'value') => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
};

const MODAL = `<div id="modal" role="dialog"><p>Want popcorn?</p><button id="no">No thanks</button></div>`;
const PAGE = `<!doctype html><title>DA Test</title><meta charset=utf-8>
<script>
window.__early = !!document.querySelector('style[data-da]');
document.addEventListener('DOMContentLoaded', () => (window.__dcl = !!document.querySelector('style[data-da]')));
</script>
<h1 id="t">Hello</h1>
<script>
let dismissed = 0;
const show = () => { const d = document.createElement('div'); d.innerHTML = ${JSON.stringify(MODAL)}; const m = d.firstChild; m.querySelector('button').onclick = () => m.remove(); document.body.append(m); };
show();
new MutationObserver(() => { if (!document.getElementById('modal') && ++dismissed === 1) setTimeout(show, 500); }).observe(document.body, { childList: true });
</script>`;

const CSS = `// ==UserScript==
// @name        e2e css
// @match       http://127.0.0.1/*
// @run-at      document-start
// ==/UserScript==
const s = document.createElement('style');
s.dataset.da = '1';
s.textContent = '#t { color: rgb(255, 0, 0) !important; }';
document.documentElement.append(s);
signal.addEventListener('abort', () => s.remove());
`;
const killer = (rev: number) => `// ==UserScript==
// @name        e2e killer
// @match       http://127.0.0.1/*
// ==/UserScript==
// rev ${rev}
globalThis.__runs = (globalThis.__runs ?? 0) + 1;
const kill = () => { const m = document.querySelector('[role="dialog"]'); if (m) m.remove(); };
kill();
const mo = new MutationObserver(() => { globalThis.__cnt = (globalThis.__cnt ?? 0) + 1; kill(); });
mo.observe(document.body, { childList: true, subtree: true });
signal.addEventListener('abort', () => mo.disconnect());
`;
const BOOM = `// ==UserScript==
// @name        e2e boom
// @match       http://127.0.0.1/*
// ==/UserScript==
throw new Error('boom-e2e');
`;

let chrome: ChildProcess | undefined;
let server: http.Server | undefined;
try {
  server = http.createServer((_, res) => (res.setHeader('content-type', 'text/html'), res.end(PAGE)));
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

  const ext = path.join(repo, 'extension/.output/chrome-mv3');
  if (!fs.existsSync(path.join(ext, 'manifest.json'))) throw new Error('run `pnpm build` first');
  fs.mkdirSync(home);
  const env = { ...process.env, DOANYTHING_HOME: path.join(home, '.doanything') };
  await execP(process.execPath, [path.join(repo, 'host/install.ts'), '--home', home, '--user-data-dir', udd]);

  const bin = await chromeBinary();
  chrome = spawn(
    bin,
    [`--user-data-dir=${udd}`, `--load-extension=${ext}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--window-size=1200,800', 'about:blank'],
    { stdio: 'ignore' },
  );
  const exited = new Promise<void>((r) => chrome!.on('exit', () => r()));
  const dta = await until('DevToolsActivePort', () => {
    const p = path.join(udd, 'DevToolsActivePort');
    return fs.existsSync(p) && fs.readFileSync(p, 'utf8').split('\n').length >= 2 ? fs.readFileSync(p, 'utf8').split('\n') : false;
  });
  const cdp = await Cdp.open(`ws://127.0.0.1:${dta[0]}${dta[1]}`);

  const da = async (...a: string[]) => (await execP(process.execPath, [path.join(repo, 'host/da.ts'), ...a], { env, timeout: 30000 })).stdout.trim();
  const put = async (id: string, code: string) => {
    const f = path.join(tmp, id + '.js');
    fs.writeFileSync(f, code);
    await da('write', id, f);
  };
  const daJson = async (tab: string, code: string) => JSON.parse(await da('eval', tab, code));

  // Allow User Scripts via chrome://extensions
  const extPage = await cdp.open_('chrome://extensions');
  await until('chrome://extensions', async () => (await extPage.eval(`typeof chrome.developerPrivate?.updateExtensionConfiguration`)) === 'function');
  await extPage.eval(`chrome.developerPrivate.updateExtensionConfiguration({ extensionId: ${JSON.stringify(EXTENSION_ID)}, userScriptsAccess: true })`);
  const mgr = await cdp.open_(`chrome-extension://${EXTENSION_ID}/manager.html`);
  const status = () => mgr.eval(`chrome.storage.session.get('status').then(r => r.status)`);
  await until('host connected', async () => (await status())?.connected, 30000);
  const reconnect = () => mgr.eval(`chrome.runtime.sendMessage({ op: 'reconnect' })`);
  await reconnect();
  await until('userScriptsAvailable', async () => (await status())?.userScriptsAvailable);
  const regIds = async (): Promise<string[]> => (await mgr.eval(`chrome.userScripts.getScripts().then(a => a.map(s => s.id).sort())`)) as string[];

  const page = await cdp.open_(base);
  await until('page loaded', async () => (await page.eval('document.readyState')) === 'complete');
  const styleOn = `getComputedStyle(document.getElementById('t')).color === 'rgb(255, 0, 0)'`;
  const modalGone = async () => {
    // wait past the re-appear (500 ms after first dismissal) and assert absence at the end
    await sleep(1500);
    return !(await page.eval(`!!document.getElementById('modal')`));
  };

  await check('1. tabs / eval / open / close', async () => {
    const tabs = await da('tabs');
    if (!tabs.includes(base)) throw new Error(`test page not listed:\n${tabs}`);
    eq(await daJson(base, 'document.title'), 'DA Test', 'title');
    const opened = await da('open', base + '?bg');
    const id = opened.split('\t')[0]!;
    if (!/^\d+$/.test(id)) throw new Error(`bad open output: ${opened}`);
    await da('close', id);
    if ((await da('tabs')).split('\n').some((l) => l.startsWith(id + '\t'))) throw new Error('tab still listed after close');
  });

  await check('2. css + modal killer applied to open tab without reload', async () => {
    await put('e2e-css', CSS);
    await put('e2e-killer', killer(1));
    await until('css applied', async () => page.eval(styleOn));
    await until('killer registered', async () => (await regIds()).includes('e2e-killer'));
    if (!(await modalGone())) throw new Error('modal present (including re-appearing one)');
    eq(await daJson(base, `getComputedStyle(document.getElementById('t')).color`), 'rgb(255, 0, 0)', 'color via da eval');
  });

  await check('3. reload keeps both; css exists at document-start', async () => {
    await page.eval('location.reload()');
    await sleep(300);
    await until('reloaded', async () => (await page.eval('document.readyState')) === 'complete');
    if (!(await page.eval(styleOn))) throw new Error('css not applied after reload');
    if (!(await modalGone())) throw new Error('modal present after reload');
    eq(await page.eval('window.__early'), true, 'style present in first inline head script (before DOMContentLoaded)');
  });

  await check('4. no churn on identical push; 3 updates leave exactly one observer', async () => {
    const runs0 = await daJson(base, 'globalThis.__runs');
    await reconnect(); // forces list + sync with identical state
    await sleep(1500);
    eq(await daJson(base, 'globalThis.__runs'), runs0, 'runs after identical resync');
    for (const rev of [2, 3, 4]) {
      await put('e2e-killer', killer(rev));
      await until(`rev ${rev} applied`, async () => (await daJson(base, 'globalThis.__runs')) === runs0 + rev - 1);
    }
    const c0 = await daJson(base, 'globalThis.__cnt ?? 0');
    await page.eval(`document.body.append(document.createElement('i'))`);
    await sleep(500);
    eq((await daJson(base, 'globalThis.__cnt ?? 0')) - c0, 1, 'observer callbacks for one mutation');
    eq(await daJson(base, 'Object.values(globalThis.__da.ac).filter(a => !a.signal.aborted).length'), 2, 'live controllers');
  });

  await check('5. disable / enable / rm', async () => {
    await da('disable', 'e2e-css');
    await until('style removed', async () => !(await page.eval(styleOn)));
    eq(await page.eval(`!!document.querySelector('style[data-da]')`), false, 'style element');
    eq((await regIds()).includes('e2e-css'), false, 'unregistered on disable');
    await da('enable', 'e2e-css');
    await until('style back', async () => page.eval(styleOn));
    await da('rm', 'e2e-css');
    await da('rm', 'e2e-killer');
    await until('style gone', async () => !(await page.eval(styleOn)));
    await until('unregistered', async () => (await regIds()).length === 0);
    eq(await da('ls'), '', 'ls');
    eq(await daJson(base, 'Object.values(globalThis.__da.ac).filter(a => !a.signal.aborted).length'), 0, 'live controllers');
  });

  await check('6. __da.errors empty; throwing script is reported', async () => {
    eq(await daJson(base, 'JSON.stringify(globalThis.__da.errors)'), '{}', 'errors');
    await put('e2e-boom', BOOM);
    await until('error recorded', async () => String(await daJson(base, `globalThis.__da.errors['e2e-boom'] ?? ''`)).includes('boom-e2e'));
    await da('rm', 'e2e-boom');
    await until('boom unregistered', async () => (await regIds()).length === 0);
  });

  await check('7. manager UI renders list, saves through UI, screenshots', async () => {
    await put('e2e-ui', CSS.replace('e2e css', 'e2e ui'));
    await until('list renders', async () => mgr.eval(`document.body.innerText.includes('e2e-ui')`));
    await mgr.eval(`[...document.querySelectorAll('nav button')].find(b => b.textContent.includes('e2e-ui')).click()`);
    await until('editor', async () => mgr.eval(`!!document.querySelector('textarea')`));
    await mgr.eval(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, t.value + '// saved-from-ui\\n'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until('save enabled', async () => mgr.eval(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Save' && !b.disabled) ? true : false`));
    await mgr.eval(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Save').click()`);
    await until('file written', async () => fs.readFileSync(path.join(home, '.doanything/scripts/e2e-ui.user.js'), 'utf8').includes('saved-from-ui'));
    const shot = async (url: string, out: string, w: number, h: number) => {
      const t = await cdp.open_(url);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }, t.sessionId);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false }, t.sessionId);
      await sleep(1200);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, t.sessionId);
      fs.writeFileSync(out, Buffer.from(data, 'base64'));
      await cdp.send('Target.closeTarget', { targetId: t.targetId });
      console.log(`     screenshot ${out}`);
    };
    await shot(`chrome-extension://${EXTENSION_ID}/popup.html`, path.join(shots, 'da-popup.png'), 380, 520);
    await shot(`chrome-extension://${EXTENSION_ID}/manager.html`, path.join(shots, 'da-manager.png'), 1100, 700);
    await da('rm', 'e2e-ui');
  });

  await check('8. clean shutdown: host exits, socket removed', async () => {
    const pid = Number((await execP('lsof', ['-t', sock]).catch(() => ({ stdout: '' }))).stdout.split('\n')[0]);
    if (!pid) throw new Error('could not find host pid via lsof');
    await cdp.send('Browser.close').catch(() => {});
    await Promise.race([exited, sleep(15000)]);
    await until('host exit', () => {
      try { process.kill(pid, 0); return false; } catch { return true; }
    });
    await until('socket removed', () => !fs.existsSync(sock));
  });
} catch (e) {
  console.log(`FAIL setup\n     ${e instanceof Error ? e.stack : e}`);
  results.push(['setup', false, String(e)]);
} finally {
  chrome?.kill('SIGKILL');
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r[1]).length;
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
