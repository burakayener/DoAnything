// @require and @resource files: downloaded once over https into ~/.doanything/cache and pinned there by URL,
// so a page load never fetches code. A `#sha256=<hex|base64>` suffix on the URL is checked, as in Tampermonkey.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { isLocalHost } from '../shared/gm.ts';
import { parseHeader } from '../shared/userscript.ts';
import type { ScriptFile } from '../shared/protocol.ts';
import { homeDir } from './store.ts';

const MAX_FILE = 2 * 1024 * 1024;
// Native messaging caps one host->extension message at 1 MB; a script and its files travel in one.
export const MAX_SCRIPT = 900_000;
const RETRY_MS = 60_000;

const cacheDir = () => path.join(homeDir(), 'cache');
const cached = (url: string) => path.join(cacheDir(), crypto.createHash('sha256').update(url).digest('hex'));
const inflight = new Set<string>();
const failed = new Map<string, { error: string; at: number }>();

// https only, on every hop, and never this machine or its network by a literal address.
// shortcut: the name is resolved here and again by fetch, so DNS rebinding between the two is not caught; pin the address with an undici dispatcher if that matters.
async function checkUrl(u: URL, lookup: (h: string) => Promise<string[]>): Promise<void> {
  if (u.protocol !== 'https:') throw new Error(`not https: ${u.href}`);
  const ips = isLocalHost(u.hostname) ? [u.hostname] : await lookup(u.hostname).catch(() => []);
  const bad = ips.find(isLocalHost);
  if (bad) throw new Error(`refusing a local address: ${u.hostname}${bad === u.hostname ? '' : ` (${bad})`}`);
}
const resolveAll = async (h: string) => (await dns.lookup(h, { all: true })).map((a) => a.address);

// Reads at most MAX_FILE bytes, whatever content-length says.
async function readCapped(r: Response): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of r.body ?? []) {
    n += c.length;
    if (n > MAX_FILE) throw new Error(`over ${MAX_FILE} bytes`);
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

export async function download(url: string, fetchImpl: typeof fetch = fetch, lookup = resolveAll): Promise<void> {
  const u = new URL(url);
  let at = u;
  let r: Response;
  for (let hop = 0; ; hop++) {
    await checkUrl(at, lookup);
    r = await fetchImpl(at.href, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const next = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
    if (!next) break;
    if (hop >= 5) throw new Error('too many redirects');
    at = new URL(next, at);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = await readCapped(r);
  const want = /[#&]sha256=([^&]+)/.exec(u.hash)?.[1];
  if (want) {
    const got = crypto.createHash('sha256').update(buf);
    const ok = /^[0-9a-f]{64}$/i.test(want) ? got.digest('hex') === want.toLowerCase() : got.digest('base64') === want;
    if (!ok) throw new Error('sha256 does not match');
  }
  fs.mkdirSync(cacheDir(), { recursive: true, mode: 0o700 });
  const file = cached(url);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  fs.writeFileSync(file + '.type', (r.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim(), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Adds a script's files from the cache. Missing ones start downloading and `onReady` fires when each settles;
// until then the script carries an error and is not registered.
export function withAssets(s: ScriptFile, onReady: () => void, fetchImpl: typeof fetch = fetch, lookup = resolveAll): ScriptFile {
  const p = parseHeader(s.code);
  if (!p.ok || (!p.meta.requires.length && !p.meta.resources.length)) return s;
  const read = (url: string): Buffer | null => {
    try {
      return fs.readFileSync(cached(url));
    } catch {}
    const f = failed.get(url);
    if (f && Date.now() - f.at < RETRY_MS) throw new Error(`could not download ${url}: ${f.error}`);
    if (!inflight.has(url)) {
      inflight.add(url);
      download(url, fetchImpl, lookup)
        .then(() => failed.delete(url), (e) => failed.set(url, { error: e instanceof Error ? e.message : String(e), at: Date.now() }))
        .finally(() => (inflight.delete(url), onReady()));
    }
    return null;
  };
  try {
    const requires: string[] = [];
    const resources: NonNullable<ScriptFile['resources']> = {};
    let waiting = false;
    for (const url of p.meta.requires) {
      const b = read(url);
      b ? requires.push(b.toString('utf8')) : (waiting = true);
    }
    for (const r of p.meta.resources) {
      const b = read(r.url);
      if (b) resources[r.name] = { mime: fs.readFileSync(cached(r.url) + '.type', 'utf8'), b64: b.toString('base64') };
      else waiting = true;
    }
    if (waiting) return { ...s, error: 'downloading its @require and @resource files' };
    const size = Buffer.byteLength(JSON.stringify({ ...s, requires, resources }));
    if (size > MAX_SCRIPT) return { ...s, error: `script and its @require/@resource files are ${Math.round(size / 1000)} KB; the limit is ${MAX_SCRIPT / 1000} KB` };
    return { ...s, requires, resources };
  } catch (e) {
    return { ...s, error: e instanceof Error ? e.message : String(e) };
  }
}
