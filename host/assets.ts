// @require and @resource files: downloaded once over https into ~/.doanything/cache and pinned there by URL,
// so a page load never fetches code. A `#sha256=<hex|base64>` suffix on the URL is checked, as in Tampermonkey.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

export async function download(url: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error(`not https: ${url}`);
  const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) });
  if (!r.url.startsWith('https:')) throw new Error(`redirected off https: ${r.url}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const len = Number(r.headers.get('content-length'));
  if (len > MAX_FILE) throw new Error(`over ${MAX_FILE} bytes`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_FILE) throw new Error(`over ${MAX_FILE} bytes`);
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
export function withAssets(s: ScriptFile, onReady: () => void, fetchImpl: typeof fetch = fetch): ScriptFile {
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
      download(url, fetchImpl)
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
