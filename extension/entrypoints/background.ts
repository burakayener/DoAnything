import { fetchBlobUrl } from '../lib/gmfetch.ts';
import { HOST_NAME } from '../../shared/constants.ts';
import { connectAllows } from '../../shared/gm.ts';
import { runsAt } from '../../shared/matchPattern.ts';
import { handleActions } from '../lib/actions.ts';
import { handleCdp, initCdp } from '../lib/cdp.ts';
import { handleInspect } from '../lib/inspect.ts';
import { ACTION_OPS, CDP_OPS, EXTENSION_OPS, INSPECT_OPS, REQUEST_TIMEOUT_MS } from '../../shared/protocol.ts';
import type { ExtensionRequest, LocateRequest, LocateResult, ScriptFile } from '../../shared/protocol.ts';
import { buildState, capResult, createPushMerger, diffRegs } from '../../shared/sync.ts';
import type { Reg, Status } from '../../shared/sync.ts';
import { abortSnippet, headerVersion, isNewer, isValidId, parseHeader } from '../../shared/userscript.ts';
import type { Meta } from '../../shared/userscript.ts';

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
    } else if (import.meta.env.FIREFOX && m?.op === 'locate') {
      const req = m as LocateRequest;
      locate(req).then(
        (result) => port?.postMessage({ id: req.id, ok: true, result }),
        (e) => port?.postMessage({ id: req.id, ok: false, error: errMsg(e) }),
      );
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
  let live: Status['scripts'] | null = null; // this worker's view; after a restart, the stored status
  let syncQueue: Promise<unknown> = Promise.resolve();

  async function tabsFor(r: Reg): Promise<number[]> {
    try {
      const tabs = await chrome.tabs.query({ url: r.matches });
      return tabs.filter((t) => t.id != null && t.url && runsAt(r, t.url)).map((t) => t.id!);
    } catch {
      return [];
    }
  }
  async function runIn(tabs: number[], r: Reg, js: Reg['js'] = r.js, allFrames = r.allFrames): Promise<void> {
    await Promise.all(
      tabs.map((tabId) =>
        chrome.userScripts
          .execute({ target: { tabId, allFrames }, js: js as [Reg['js'][0]], world: r.world, ...(r.worldId ? { worldId: r.worldId } : {}), injectImmediately: true })
          .catch(() => {}), // chrome:// pages, discarded tabs...
      ),
    );
  }
  const abortJs = (r: Reg) => [{ code: abortSnippet(r.id) }];

  // ---- GM tokens: a script proves which script it is with HMAC(secret, id), baked into its own world's code ----
  let secret: Promise<CryptoKey> | undefined;
  const key = () =>
    (secret ??= (async () => {
      let raw = (await chrome.storage.local.get('gmSecret')).gmSecret as string | undefined;
      if (!raw) await chrome.storage.local.set({ gmSecret: (raw = crypto.randomUUID() + crypto.randomUUID()) });
      return crypto.subtle.importKey('raw', new TextEncoder().encode(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    })());
  async function tokenFor(id: string): Promise<string> {
    const sig = await crypto.subtle.sign('HMAC', await key(), new TextEncoder().encode(id));
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function sync(files: ScriptFile[]): Promise<void> {
    const tokens = new Map(await Promise.all(files.map(async (f) => [f.id, await tokenFor(f.id)] as const)));
    const { regs, infos } = buildState(files, (id) => tokens.get(id)!);
    live = infos; // before any injection: a script's first GM call must find itself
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
    // Granted scripts' own worlds may message the extension; the default world may not.
    for (const r of regs) if (r.worldId) await attempt(r.id, () => chrome.userScripts.configureWorld({ worldId: r.worldId, messaging: true }));
    for (const r of add) if (await attempt(r.id, () => chrome.userScripts.register([r]))) await runIn(await tabsFor(r), r);
    for (const { old, next } of update) {
      if (!(await attempt(next.id, () => chrome.userScripts.update([next])))) continue;
      const nowTabs = new Set(await tabsFor(next));
      const oldTabs = await tabsFor(old);
      const moved = old.world !== next.world || old.worldId !== next.worldId;
      await runIn(moved ? oldTabs : oldTabs.filter((t) => !nowTabs.has(t)), old, abortJs(old), true);
      await runIn([...nowTabs], next);
    }
    if (remove.length) {
      const oldTabs = await Promise.all(remove.map(async (r) => [r, await tabsFor(r)] as const));
      for (const [r, tabs] of oldTabs) {
        if (await attempt(r.id, () => chrome.userScripts.unregister({ ids: [r.id] }))) await runIn(tabs, r, abortJs(r), true);
      }
    }
    for (const r of current) if (r.worldId && !regs.some((x) => x.worldId === r.worldId)) await chrome.userScripts.resetWorldConfiguration(r.worldId).catch(() => {});
    // A deleted script's stored values go with it; a disabled one keeps them.
    const gone = (await chrome.storage.local.getKeys()).filter((k) => k.startsWith('gm:') && !files.some((f) => 'gm:' + f.id === k));
    if (gone.length) await chrome.storage.local.remove(gone);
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

  // Gecko: the host's BiDi driver finds a tab by the nonce this leaves in the page's main world.
  async function locate(req: LocateRequest): Promise<LocateResult> {
    const t = await resolveTab(req.tab);
    const nonce = crypto.randomUUID();
    try {
      await chrome.scripting.executeScript({ target: { tabId: t.id!, frameIds: [0] }, world: 'MAIN', func: (n: string) => void ((globalThis as any)[Symbol.for('doanything.locate')] = n), args: [nonce] });
    } catch {
      throw new Error('cannot inspect this page (about: pages and the add-on store are not scriptable)');
    }
    return { tabId: t.id!, url: t.url ?? '', active: !!t.active, windowId: t.windowId, nonce };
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
    if (req.op === 'status')
      return { browser: import.meta.env.FIREFOX ? 'firefox' : 'chrome', version: chrome.runtime.getManifest().version, userScriptsAvailable: await userScriptsAvailable() };
    const tab = await resolveTab(req.tab);
    if (!import.meta.env.FIREFOX && (CDP_OPS as readonly string[]).includes(req.op)) return handleCdp(req as Parameters<typeof handleCdp>[0], tab.id!);
    if (req.op === 'close') {
      await chrome.tabs.remove(tab.id!);
      return null;
    }
    if (req.op === 'eval') {
      if (!chrome.userScripts?.execute)
        throw new Error(import.meta.env.FIREFOX ? 'user scripts are off: click "Grant permissions" in the DoAnything page (see da doctor)' : 'user scripts are off: turn on "Allow User Scripts" for DoAnything in chrome://extensions (see da doctor)');
      const res = await chrome.userScripts.execute({ target: { tabId: tab.id! }, js: [{ code: req.code }], injectImmediately: true, ...(req.main ? { world: 'MAIN' as const } : {}) });
      const first = res[0];
      if (!first) throw new Error('no result (frame not available)');
      if (first.error) throw new Error(first.error);
      return capResult(first.result);
    }
    if (!import.meta.env.FIREFOX && (INSPECT_OPS as readonly string[]).includes(req.op)) return handleInspect(req as Parameters<typeof handleInspect>[0], tab);
    if (!import.meta.env.FIREFOX && (ACTION_OPS as readonly string[]).includes(req.op)) return handleActions(req as Parameters<typeof handleActions>[0], tab.id!);
    throw new Error(`op not implemented yet: ${req.op}`);
  }

  // ---- GM_* calls from granted scripts (each in its own world, proving itself with its token) ----
  async function grantedMeta(m: any): Promise<Meta> {
    if (typeof m?.id !== 'string' || !isValidId(m.id) || typeof m.token !== 'string' || m.token !== (await tokenFor(m.id))) throw new Error('not allowed');
    const scripts = live ?? ((await chrome.storage.session.get(STATUS_KEY))[STATUS_KEY] as Status | undefined)?.scripts ?? [];
    const s = scripts.find((x) => x.id === m.id && x.enabled && !x.error);
    const p = s && parseHeader(s.code);
    if (!p?.ok) throw new Error('script is off or gone');
    return p.meta;
  }
  const httpUrl = (u: unknown) => {
    const url = new URL(String(u));
    if (!/^https?:$/.test(url.protocol)) throw new Error(`only http(s) URLs: ${url.protocol}`);
    return url;
  };
  const pageHost = (sender: chrome.runtime.MessageSender) => {
    try {
      return new URL(sender.url ?? sender.tab?.url ?? '').hostname;
    } catch {
      return '';
    }
  };
  const reach = (meta: Meta, url: URL, sender: chrome.runtime.MessageSender) => {
    if (!connectAllows(meta.connects, url.hostname, pageHost(sender))) throw new Error(`@connect does not allow ${url.hostname}; add // @connect ${url.hostname}`);
  };
  let valueChain: Promise<unknown> = Promise.resolve();
  const editValues = (id: string, fn: (v: Record<string, unknown>) => void) =>
    (valueChain = valueChain.then(async () => {
      const k = 'gm:' + id;
      const v = ((await chrome.storage.local.get(k))[k] ?? {}) as Record<string, unknown>;
      fn(v);
      await chrome.storage.local.set({ [k]: v });
    }));
  // Open value ports per script id; a port is stored only after the same id+token check as a GM call.
  const valuePorts = new Map<string, Set<chrome.runtime.Port>>();
  const VALUE_GRANTS = ['getValue', 'setValue', 'deleteValue', 'listValues', 'addValueChangeListener', 'removeValueChangeListener'];
  const onUserScriptConnect = async (port: chrome.runtime.Port) => {
    let gone = false;
    let id = '';
    port.onDisconnect.addListener(() => ((gone = true), valuePorts.get(id)?.delete(port)));
    try {
      const m = JSON.parse(port.name);
      const meta = await grantedMeta(m);
      if (!VALUE_GRANTS.some((g) => meta.grants.includes(g))) throw new Error('no value grant');
      id = m.id;
      if (!gone) valuePorts.set(id, (valuePorts.get(id) ?? new Set()).add(port));
    } catch {
      port.disconnect();
    }
  };
  // A port that died before its onDisconnect ran throws here; the value is already saved, so just drop it.
  const broadcast = (id: string, msg: unknown) =>
    valuePorts.get(id)?.forEach((p) => {
      try {
        p.postMessage(msg);
      } catch {
        valuePorts.get(id)?.delete(p);
      }
    });
  const MAX_BODY = 16 * 1024 * 1024;
  const b64 = (u8: Uint8Array) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(s);
  };

  const safeDecode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  // GM_download fetches in the offscreen document (see entrypoints/offscreen), which hands back a blob URL.
  // Gecko has no offscreen document: its event page has a DOM and fetches itself.
  let creating: Promise<void> | null = null;
  async function offscreenFetch(href: string): Promise<{ url: string; name: string }> {
    if (import.meta.env.FIREFOX) return fetchBlobUrl(href);
    // Looked up each time: Chrome may have closed the document, and a restarted worker has no memory of it.
    if (!(await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] })).length)
      await (creating ??= chrome.offscreen
        .createDocument({ url: '/offscreen.html', reasons: [chrome.offscreen.Reason.BLOBS], justification: 'Save GM_download files fetched without following redirects' })
        .finally(() => (creating = null)));
    const r = await chrome.runtime.sendMessage({ op: 'offscreen:fetch', url: href });
    if (!r || r.error) throw new Error(r?.error ?? 'the offscreen document did not answer');
    return r;
  }
  const revokeBlob = (url: string) => (import.meta.env.FIREFOX ? URL.revokeObjectURL(url) : void chrome.runtime.sendMessage({ op: 'offscreen:revoke', url }).catch(() => {}));
  // A blob is read while the download runs, which can wait on a Save As dialog: free it only once the download ends.
  chrome.downloads.onChanged.addListener(async (d) => {
    if (d.state?.current !== 'complete' && d.state?.current !== 'interrupted') return;
    const [item] = await chrome.downloads.search({ id: d.id });
    if (item?.url.startsWith('blob:' + chrome.runtime.getURL(''))) revokeBlob(item.url);
  });

  // In-flight GM_xmlhttpRequest calls by script id + caller's request id, so a script can only abort its own.
  const inflight = new Map<string, AbortController>();
  async function gm(m: any, sender: chrome.runtime.MessageSender): Promise<unknown> {
    const meta = await grantedMeta(m);
    const need = (...g: string[]) => {
      if (!g.some((x) => meta.grants.includes(x))) throw new Error(`add // @grant GM_${g[0]}`);
    };
    switch (m.op) {
      case 'values':
        need('getValue', 'setValue', 'deleteValue', 'listValues');
        return (await chrome.storage.local.get('gm:' + m.id))['gm:' + m.id] ?? {};
      case 'set':
        need('setValue');
        await editValues(m.id, (v) => void (v[String(m.key)] = m.value));
        return void broadcast(m.id, { key: String(m.key), value: m.value, src: m.src });
      case 'del':
        need('deleteValue');
        await editValues(m.id, (v) => void delete v[String(m.key)]);
        return void broadcast(m.id, { key: String(m.key), del: true, src: m.src });
      case 'openInTab': {
        need('openInTab');
        const t = sender.tab;
        return void (await chrome.tabs.create({ url: httpUrl(m.url).href, active: !!m.active, ...(t?.id != null ? { openerTabId: t.id, index: t.index + 1, windowId: t.windowId } : {}) }));
      }
      case 'notification':
        need('notification');
        return void (await chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('/icon-128.png'), title: String(m.title).slice(0, 200), message: String(m.text).slice(0, 1000) }));
      case 'download': {
        need('download');
        const url = httpUrl(m.url);
        reach(meta, url, sender);
        const blob = await offscreenFetch(url.href);
        // A bare file name: the downloads API refuses paths that climb out of the folder anyway. A blob URL has no
        // name of its own: the script's, else the server's, else the URL's last path segment.
        const name = String(m.name || blob.name || safeDecode(url.pathname.split('/').pop() ?? ''));
        const filename = [...(name.split(/[\\/]/).pop()!.replace(/^\.+/, '').replace(/[<>:"|?*\x00-\x1f]/g, '_') || 'download')].slice(0, 150).join('');
        try {
          return void (await chrome.downloads.download({ url: blob.url, filename }));
        } catch (e) {
          revokeBlob(blob.url);
          throw e;
        }
      }
      case 'xhrAbort':
        need('xmlhttpRequest', 'xmlHttpRequest');
        return void inflight.get(`${m.id}\0${String(m.rid)}`)?.abort(new Error('aborted'));
      case 'xhr': {
        need('xmlhttpRequest', 'xmlHttpRequest');
        const q = m.req ?? {};
        const url = httpUrl(q.url);
        reach(meta, url, sender);
        const ac = new AbortController();
        const key = `${m.id}\0${String(m.rid)}`;
        inflight.set(key, ac);
        const timer = q.timeout > 0 ? setTimeout(() => ac.abort(new Error('timed out')), Math.min(q.timeout, 120_000)) : undefined;
        try {
          const body = q.body?.b64 != null ? Uint8Array.from(atob(q.body.b64), (c) => c.charCodeAt(0)) : q.body?.text;
          const headers = Object.entries((q.headers ?? {}) as Record<string, unknown>).map(([k, v]) => [String(k), String(v)] as [string, string]);
          // A redirect would carry the request, cookies and all, to a host never checked (a worker cannot read where it
          // points), so none is followed: the script gets an error and requests the final URL itself.
          const r = await fetch(url, { method: String(q.method || 'GET'), headers, body, credentials: q.anonymous ? 'omit' : 'include', signal: ac.signal, redirect: 'error' }).catch((e) => {
            throw ac.signal.aborted ? e : new Error(`request failed (redirects are not followed): ${errMsg(e)}`);
          });
          const buf = new Uint8Array(await r.arrayBuffer());
          if (buf.length > MAX_BODY) throw new Error(`response is over ${MAX_BODY} bytes`);
          return { status: r.status, statusText: r.statusText, finalUrl: r.url, headers: [...r.headers].map(([k, v]) => `${k}: ${v}`).join('\r\n'), mime: r.headers.get('content-type') ?? '', b64: b64(buf) };
        } catch (e) {
          throw ac.signal.aborted ? ac.signal.reason : e;
        } finally {
          clearTimeout(timer);
          if (inflight.get(key) === ac) inflight.delete(key);
        }
      }
    }
    throw new Error(`unknown GM call: ${m.op}`);
  }
  const onUserScriptMessage = (m: any, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => {
    gm(m, sender).then(
      (result) => reply({ result }),
      (e) => reply({ error: errMsg(e) }),
    );
    return true;
  };
  // Gecko has no onUserScript* events until the optional userScripts permission is granted.
  let listening = false;
  function listenUserScripts(): boolean {
    if (!listening && chrome.runtime.onUserScriptMessage) {
      chrome.runtime.onUserScriptConnect.addListener(onUserScriptConnect);
      chrome.runtime.onUserScriptMessage.addListener(onUserScriptMessage);
      listening = true;
    }
    return listening;
  }
  listenUserScripts();

  // Menu commands live in the script's own world; the popup reads and runs them there.
  async function inWorld(tabId: number, scriptId: string, code: string): Promise<unknown> {
    if (!isValidId(scriptId)) throw new Error('bad script id');
    const [r] = await chrome.userScripts.execute({ target: { tabId }, worldId: scriptId, js: [{ code }], injectImmediately: true });
    if (r?.error) throw new Error(r.error);
    return r?.result ?? null;
  }

  function reconnect(): Promise<unknown> {
    backoff = 1000;
    if (port) {
      // Port already open: force a resync (e.g. after "Allow User Scripts" was turned on).
      // The scripts arrive as pushes ahead of this answer; wait for them to be applied.
      return hostRequest({ op: 'resend' }).then(() => syncQueue);
    }
    connect();
    return Promise.resolve(null);
  }
  chrome.permissions.onAdded.addListener(() => {
    // shortcut: if the API only shows up after a restart, reload once; unverified, a grant needs the browser's prompt.
    if (!listenUserScripts() && import.meta.env.FIREFOX) return chrome.runtime.reload();
    void reconnect().catch((e) => log('reconnect', e));
  });

  // ---- UI bridge (own extension pages only) ----
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    let job: Promise<unknown>;
    if (msg?.op === 'reconnect') job = reconnect();
    else if (msg?.op === 'write') job = hostRequest({ op: 'write', scriptId: String(msg.scriptId), code: String(msg.code), startOff: msg.startOff === true });
    else if (msg?.op === 'setEnabled') job = hostRequest({ op: 'setEnabled', scriptId: String(msg.scriptId), enabled: !!msg.enabled });
    else if (msg?.op === 'remove') job = hostRequest({ op: 'remove', scriptId: String(msg.scriptId) });
    else if (msg?.op === 'menus') job = inWorld(Number(msg.tabId), String(msg.scriptId), 'globalThis.__daMenu?.list() ?? []');
    else if (msg?.op === 'runMenu') job = inWorld(Number(msg.tabId), String(msg.scriptId), `void globalThis.__daMenu?.run(${Number(msg.cmd)})`);
    else return false;
    job.then(
      (result) => sendResponse({ ok: true, result }),
      (e) => sendResponse({ ok: false, error: errMsg(e) }),
    );
    return true;
  });

  // ---- install from a .user.js link, and updates ----
  // Opening a userscript URL shows our install page beside it, where a person sees what it can do before it runs.
  // One offer per load: onUpdated fires several times while a tab loads. Forgotten when the load ends,
  // so clicking install again or reloading the .user.js page offers it again.
  const offered = new Set<number>();
  chrome.tabs.onUpdated.addListener((tabId, c, tab) => {
    if (c.status === 'complete') return void offered.delete(tabId);
    const url = c.url ?? (c.status === 'loading' ? tab.url : undefined);
    if (!url || !/^https:\/\/[^?#]+\.user\.js([?#]|$)/i.test(url) || offered.has(tabId)) return;
    offered.add(tabId);
    void chrome.tabs.create({ url: chrome.runtime.getURL('/manager.html#/install?url=' + encodeURIComponent(url)), index: tab.index + 1, openerTabId: tabId });
  });

  // Once a day: note newer versions in storage ("updates"). Never applied here: a person reviews each one on the install page.
  async function checkUpdates(): Promise<void> {
    const st = (await chrome.storage.session.get(STATUS_KEY))[STATUS_KEY] as Status | undefined;
    const updates: Record<string, { version: string; url: string }> = {};
    for (const s of st?.scripts ?? []) {
      const p = parseHeader(s.code);
      if (!p.ok) continue;
      const code = p.meta.downloadURL || p.meta.updateURL;
      const check = p.meta.updateURL || code;
      if (!check?.startsWith('https://') || !code.startsWith('https://')) continue;
      try {
        const r = await fetch(check, { credentials: 'omit', signal: AbortSignal.timeout(15_000) });
        const v = r.ok ? headerVersion((await r.text()).slice(0, 200_000)) : '';
        if (v && isNewer(v, p.meta.version)) updates[s.id] = { version: v, url: code };
      } catch {} // offline, moved: try again tomorrow
    }
    await chrome.storage.local.set({ updates });
  }
  chrome.alarms.onAlarm.addListener((a) => a.name === 'updates' && void checkUpdates());
  void chrome.alarms.get('updates').then((a) => void (a ?? chrome.alarms.create('updates', { delayInMinutes: 1, periodInMinutes: 24 * 60 })));

  if (!import.meta.env.FIREFOX) initCdp();
  chrome.runtime.onStartup.addListener(connect);
  chrome.runtime.onInstalled.addListener(connect);
  // The manager's Problems block is the setup page.
  chrome.runtime.onInstalled.addListener((d) => d.reason === 'install' && void chrome.tabs.create({ url: chrome.runtime.getURL('/manager.html') }));
  connect();
});
