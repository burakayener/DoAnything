import { HOST_NAME } from '../../shared/constants.ts';
import { matchesAny } from '../../shared/matchPattern.ts';
import { ACTION_OPS, handleActions } from '../lib/actions.ts';
import { CDP_OPS, handleCdp, initCdp } from '../lib/cdp.ts';
import { INSPECT_OPS, handleInspect } from '../lib/inspect.ts';
import { EXTENSION_OPS, REQUEST_TIMEOUT_MS } from '../../shared/protocol.ts';
import type { ExtensionRequest, ScriptFile } from '../../shared/protocol.ts';
import { buildState, capResult, createPushMerger, diffRegs } from '../../shared/sync.ts';
import type { Reg, Status } from '../../shared/sync.ts';
import { abortSnippet } from '../../shared/userscript.ts';

const STATUS_KEY = 'status';
const log = (...a: unknown[]) => console.warn('[da]', ...a);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default defineBackground(() => {
  // ---- status for the UI (chrome.storage.session) ----
  let statusChain: Promise<unknown> = Promise.resolve();
  const patchStatus = (patch: Partial<Status>) => {
    statusChain = statusChain
      .then(async () => {
        const cur = ((await chrome.storage.session.get(STATUS_KEY))[STATUS_KEY] ?? {
          connected: false,
          lastError: null,
          userScriptsAvailable: false,
          scripts: [],
        }) as Status;
        await chrome.storage.session.set({ [STATUS_KEY]: { ...cur, ...patch } });
      })
      .catch((e) => log('status', e));
    return statusChain;
  };
  async function userScriptsAvailable(): Promise<boolean> {
    try {
      await chrome.userScripts.getScripts();
      return true;
    } catch {
      return false; // API missing or "Allow User Scripts" toggle off
    }
  }

  // ---- native connection ----
  let port: chrome.runtime.Port | null = null;
  let backoff = 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let nextId = 1;
  const merge = createPushMerger();

  function connect(): void {
    if (port) return;
    clearTimeout(timer);
    let p: chrome.runtime.Port;
    try {
      p = chrome.runtime.connectNative(HOST_NAME);
    } catch (e) {
      return void onDown(errMsg(e));
    }
    port = p;
    p.onMessage.addListener((m) => {
      backoff = 1000;
      onNative(m);
    });
    p.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? 'host disconnected';
      if (port === p) onDown(reason);
    });
    void patchStatus({ connected: true, lastError: null });
    void userScriptsAvailable().then((userScriptsAvailable) => patchStatus({ userScriptsAvailable }));
  }
  function onDown(reason: string): void {
    port = null;
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('host disconnected'));
      pending.delete(id);
    }
    void patchStatus({ connected: false, lastError: reason });
    clearTimeout(timer);
    timer = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  }

  function hostRequest(msg: Record<string, unknown>): Promise<unknown> {
    if (!port) return Promise.reject(new Error('host not connected'));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        pending.delete(id);
        reject(new Error('host request timed out'));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer: t });
      try {
        port!.postMessage({ id, ...msg });
      } catch (e) {
        clearTimeout(t);
        pending.delete(id);
        reject(e as Error);
      }
    });
  }

  function onNative(m: any): void {
    if (m?.op === 'scripts') {
      const all = merge(m);
      if (all) syncQueue = syncQueue.then(() => sync(all)).catch((e) => log('sync', e));
    } else if ((EXTENSION_OPS as readonly string[]).includes(m?.op)) {
      const req = m as ExtensionRequest;
      handle(req).then(
        (result) => port?.postMessage({ id: req.id, ok: true, result }),
        (e) => port?.postMessage({ id: req.id, ok: false, error: errMsg(e) }),
      );
    } else if (typeof m?.id === 'number') {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error ?? 'host error'));
    }
  }

  // ---- scripts sync ----
  let syncQueue: Promise<unknown> = Promise.resolve();

  async function tabsFor(r: Reg): Promise<number[]> {
    try {
      const tabs = await chrome.tabs.query({ url: r.matches });
      return tabs.filter((t) => t.id != null && t.url && !matchesAny(r.excludeMatches, t.url)).map((t) => t.id!);
    } catch {
      return [];
    }
  }
  async function runIn(tabs: number[], code: string, world: Reg['world'], allFrames: boolean): Promise<void> {
    await Promise.all(
      tabs.map((tabId) =>
        chrome.userScripts
          .execute({ target: { tabId, allFrames }, js: [{ code }], world, injectImmediately: true })
          .catch(() => {}), // chrome:// pages, discarded tabs...
      ),
    );
  }

  async function sync(files: ScriptFile[]): Promise<void> {
    const { regs, infos } = buildState(files);
    const available = await userScriptsAvailable();
    if (!available) return void (await patchStatus({ userScriptsAvailable: false, scripts: infos }));
    const current = (await chrome.userScripts.getScripts()) as Reg[];
    const { add, update, remove } = diffRegs(regs, current);
    const failed = new Map<string, string>();
    const attempt = async (id: string, fn: () => Promise<void>) => {
      try {
        await fn();
        return true;
      } catch (e) {
        failed.set(id, errMsg(e));
        return false;
      }
    };
    for (const r of add) if (await attempt(r.id, () => chrome.userScripts.register([r]))) await runIn(await tabsFor(r), r.js[0]!.code, r.world, r.allFrames);
    for (const { old, next } of update) {
      if (!(await attempt(next.id, () => chrome.userScripts.update([next])))) continue;
      const nowTabs = new Set(await tabsFor(next));
      const oldTabs = await tabsFor(old);
      const abort = old.world !== next.world ? oldTabs : oldTabs.filter((t) => !nowTabs.has(t));
      await runIn(abort, abortSnippet(old.id), old.world, true);
      await runIn([...nowTabs], next.js[0]!.code, next.world, next.allFrames);
    }
    if (remove.length) {
      const oldTabs = await Promise.all(remove.map(async (r) => [r, await tabsFor(r)] as const));
      for (const [r, tabs] of oldTabs) {
        if (await attempt(r.id, () => chrome.userScripts.unregister({ ids: [r.id] }))) await runIn(tabs, abortSnippet(r.id), r.world, true);
      }
    }
    const scripts = infos.map((i) => (failed.has(i.id) ? { ...i, error: failed.get(i.id) } : i));
    await patchStatus({ userScriptsAvailable: true, scripts });
  }

  // ---- requests from the host ----
  async function resolveTab(tab: number | string): Promise<chrome.tabs.Tab> {
    if (typeof tab === 'number') {
      try {
        return await chrome.tabs.get(tab);
      } catch {
        throw new Error(`no tab with id ${tab}`);
      }
    }
    const t = (await chrome.tabs.query({})).find((x) => x.url?.includes(tab));
    if (!t) throw new Error(`no open tab URL contains "${tab}"`);
    return t;
  }

  async function handle(req: ExtensionRequest): Promise<unknown> {
    if (req.op === 'tabs') {
      return (await chrome.tabs.query({})).map((t) => ({ id: t.id, url: t.url, title: t.title, active: t.active, windowId: t.windowId }));
    }
    if (req.op === 'open') {
      const created = await chrome.tabs.create({ url: req.url, active: false });
      const id = created.id!;
      let onUpd: ((i: number, c: { status?: string }) => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          onUpd = (i, c) => i === id && c.status === 'complete' && resolve();
          chrome.tabs.onUpdated.addListener(onUpd);
          timer = setTimeout(() => reject(new Error('timeout: the page did not finish loading')), REQUEST_TIMEOUT_MS - 2000);
          chrome.tabs.get(id).then((t) => t.status === 'complete' && resolve(), reject);
        });
      } catch (e) {
        await chrome.tabs.remove(id).catch(() => {});
        throw e;
      } finally {
        clearTimeout(timer);
        if (onUpd) chrome.tabs.onUpdated.removeListener(onUpd);
      }
      const t = await chrome.tabs.get(id);
      return { id, url: t.url, title: t.title };
    }
    const tab = await resolveTab(req.tab);
    if ((CDP_OPS as readonly string[]).includes(req.op)) return handleCdp(req as Parameters<typeof handleCdp>[0], tab.id!);
    if (req.op === 'close') {
      await chrome.tabs.remove(tab.id!);
      return null;
    }
    if (req.op === 'eval') {
      const res = await chrome.userScripts.execute({ target: { tabId: tab.id! }, js: [{ code: req.code }], injectImmediately: true, ...(req.main ? { world: 'MAIN' as const } : {}) });
      const first = res[0];
      if (!first) throw new Error('no result (frame not available)');
      if (first.error) throw new Error(first.error);
      return capResult(first.result);
    }
    if ((INSPECT_OPS as readonly string[]).includes(req.op)) return handleInspect(req as Parameters<typeof handleInspect>[0], tab);
    if ((ACTION_OPS as readonly string[]).includes(req.op)) return handleActions(req as Parameters<typeof handleActions>[0], tab.id!);
    throw new Error(`op not implemented yet: ${req.op}`);
  }

  // ---- UI bridge (own extension pages only) ----
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    let job: Promise<unknown>;
    if (msg?.op === 'reconnect') {
      backoff = 1000;
      if (port) {
        // Port already open: force a resync (e.g. after "Allow User Scripts" was turned on).
        job = hostRequest({ op: 'list' }).then((files) => {
          syncQueue = syncQueue.then(() => sync(files as ScriptFile[])).catch((e) => log('sync', e));
          return syncQueue;
        });
      } else {
        connect();
        job = Promise.resolve(null);
      }
    } else if (msg?.op === 'write') job = hostRequest({ op: 'write', scriptId: String(msg.scriptId), code: String(msg.code) });
    else if (msg?.op === 'setEnabled') job = hostRequest({ op: 'setEnabled', scriptId: String(msg.scriptId), enabled: !!msg.enabled });
    else if (msg?.op === 'remove') job = hostRequest({ op: 'remove', scriptId: String(msg.scriptId) });
    else return false;
    job.then(
      (result) => sendResponse({ ok: true, result }),
      (e) => sendResponse({ ok: false, error: errMsg(e) }),
    );
    return true;
  });

  initCdp();
  chrome.runtime.onStartup.addListener(connect);
  chrome.runtime.onInstalled.addListener(connect);
  connect();
});
