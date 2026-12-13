import fs from 'node:fs';
import net from 'node:net';
import { createFrameDecoder, encodeFrame } from '../shared/framing.ts';
import { EXTENSION_OPS, REQUEST_TIMEOUT_MS } from '../shared/protocol.ts';
import type { Push, ScriptFile } from '../shared/protocol.ts';
import { withAssets } from './assets.ts';
import * as store from './store.ts';
import { lockedSync, syncConfigured } from './sync.ts';

// stdout is reserved for native-messaging frames: log to stderr only.
const log = (...a: unknown[]) => console.error('[da-host]', ...a);
const PUSH_LIMIT = 900_000;
// Test-only override, kept tiny.
const timeoutMs = Number(process.env.DOANYTHING_TIMEOUT_MS) || REQUEST_TIMEOUT_MS;

const send = (msg: unknown) => process.stdout.write(encodeFrame(msg));

store.ensureDirs();
const SOCK = store.sockPath(store.hostBrowser());

// ---- scripts push ----
let lastPushed = '';
function push(): void {
  // Files are fetched only for scripts that are on: installing one turned off downloads nothing.
  const scripts = store.list().map((s) => (s.enabled ? withAssets(s, safePush) : s));
  const key = JSON.stringify(scripts);
  if (key === lastPushed) return;
  lastPushed = key;
  const batches: ScriptFile[][] = [[]];
  let size = 0;
  for (const s of scripts) {
    const n = Buffer.byteLength(JSON.stringify(s)) + 1;
    if (size + n > PUSH_LIMIT && batches.at(-1)!.length) (batches.push([]), (size = 0));
    batches.at(-1)!.push(s);
    size += n;
  }
  batches.forEach((b, i) => {
    const msg: Push = { op: 'scripts', scripts: b };
    if (i < batches.length - 1) msg.partial = true;
    send(msg);
  });
}
function safePush(): void {
  try {
    push();
  } catch (e) {
    log('push failed', e);
  }
}

// ---- sync (only when sync.json exists) ----
// Scripts as of the last sync start: the watcher only syncs when they differ, so files the sync itself
// wrote cause at most one extra no-op sync, never a loop.
let syncedKey = '';
let syncing = false;
async function trySync(): Promise<void> {
  if (syncing || !syncConfigured()) return;
  syncing = true;
  try {
    syncedKey = JSON.stringify(store.list());
    const r = await lockedSync();
    if (r && (r.pushed || r.pulled || r.conflicts || r.errors.length)) log('sync', JSON.stringify(r));
  } catch (e) {
    log('sync failed', e instanceof Error ? e.message : e);
  } finally {
    syncing = false;
  }
}
const syncTimer = setInterval(trySync, 60_000);
syncTimer.unref();

let debounce: NodeJS.Timeout | undefined;
const watcher = fs.watch(store.scriptsDir(), () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    safePush();
    try {
      if (JSON.stringify(store.list()) !== syncedKey) void trySync();
    } catch (e) {
      log('sync check failed', e);
    }
  }, 100);
});
watcher.on('error', (e) => log('watch error', e));

// ---- requests from the extension ----
function handleHostRequest(m: { id: number; op: string; scriptId?: string; code?: string; enabled?: boolean; startOff?: boolean }): void {
  try {
    let result: unknown = null;
    // Sent again as batched pushes: one reply holding every script and its files could pass the 1 MB message cap.
    if (m.op === 'resend') {
      lastPushed = '';
      push();
    } else if (m.op === 'write') store.write(String(m.scriptId), String(m.code), m.startOff === true);
    else if (m.op === 'setEnabled') store.setEnabled(String(m.scriptId), !!m.enabled);
    else if (m.op === 'remove') store.remove(String(m.scriptId));
    else throw new Error(`unknown op: ${m.op}`);
    send({ id: m.id, ok: true, result });
  } catch (e) {
    send({ id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

// ---- da CLI socket ----
type Pending = { sock: net.Socket; cliId: unknown; timer: NodeJS.Timeout };
const pending = new Map<number, Pending>();
let nextId = 1;

function reply(sock: net.Socket, msg: unknown): void {
  if (!sock.destroyed) sock.write(JSON.stringify(msg) + '\n');
}

function settle(id: number, msg: { ok: boolean; result?: unknown; error?: string }): void {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  reply(p.sock, { ...msg, id: p.cliId });
}

const decoder = createFrameDecoder((msg) => {
  const m = msg as { id?: number; op?: string; ok?: boolean; result?: unknown; error?: string };
  if (typeof m.id !== 'number') return;
  if (m.op) handleHostRequest(m as Parameters<typeof handleHostRequest>[0]);
  else settle(m.id, m as { ok: boolean });
});

const sockets = new Set<net.Socket>();
const server = net.createServer((sock) => {
  sockets.add(sock);
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (d: string) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let req: { id?: unknown; op?: string; [k: string]: unknown };
      try {
        req = JSON.parse(line);
      } catch {
        reply(sock, { id: null, ok: false, error: 'bad json' });
        continue;
      }
      if (!(EXTENSION_OPS as readonly string[]).includes(String(req.op))) {
        reply(sock, { id: req.id, ok: false, error: `unknown op: ${req.op}` });
        continue;
      }
      const id = nextId++;
      const timer = setTimeout(() => settle(id, { ok: false, error: 'timeout: the extension did not answer' }), timeoutMs);
      pending.set(id, { sock, cliId: req.id, timer });
      send({ ...req, id });
    }
  });
  const drop = () => {
    sockets.delete(sock);
    for (const [id, p] of pending) if (p.sock === sock) (clearTimeout(p.timer), pending.delete(id));
  };
  sock.on('close', drop);
  sock.on('error', drop);
});
server.on('error', (e) => (log('socket server error', e), shutdown()));

fs.rmSync(SOCK, { force: true }); // stale socket from a crashed host
server.listen(SOCK, () => {
  fs.chmodSync(SOCK, 0o600);
  safePush();
  void trySync();
});

// ---- lifecycle ----
let closing = false;
function shutdown(): void {
  if (closing) return;
  closing = true;
  clearTimeout(debounce);
  clearInterval(syncTimer);
  watcher.close();
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
  for (const s of sockets) s.destroy();
  server.close();
  fs.rmSync(SOCK, { force: true });
  process.exit(0);
}

process.stdin.on('data', (c: Buffer) => {
  try {
    decoder.push(c);
  } catch (e) {
    log('bad frame', e);
    shutdown();
  }
});
process.stdin.on('end', shutdown);
process.stdin.on('error', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
