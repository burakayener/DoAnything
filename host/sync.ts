import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { homeDir, list, write, setEnabled, remove } from './store.ts';

export type Remote = { id: string; code: string; enabled: boolean; deleted: boolean; rev: number; updated_at: number };
export type Base = { rev: number; hash: string | null }; // hash null = deleted
export type Local = { code: string; enabled: boolean };
export type Action = { id: string; op: 'nothing' | 'push' | 'pull' | 'record' | 'conflict' };
export type Summary = { pushed: number; pulled: number; conflicts: number; errors: string[] };

const syncJson = () => path.join(homeDir(), 'sync.json');
const stateJson = () => path.join(homeDir(), 'sync-state.json');

export const hashOf = (s: { enabled: boolean; code: string } | null | undefined): string | null =>
  s ? crypto.createHash('sha256').update(`${s.enabled}\n${s.code}`).digest('hex') : null;
const remoteHash = (r: Remote | null | undefined) => (r && !r.deleted ? hashOf(r) : null);

// Decision for one id. local: null = no file; remote: null = no row; base: null = never synced.
export function planOne(local: Local | null | undefined, remote: Remote | null | undefined, base: Base | null | undefined): Action['op'] {
  // No remote row (not a tombstone) = the server does not know this id (reset DB, new URL): the base is stale.
  // Only a tombstone may delete a local script.
  if (!remote) base = null;
  const lh = hashOf(local);
  const localChanged = lh !== (base?.hash ?? null);
  const remoteChanged = (remote?.rev ?? 0) !== (base?.rev ?? 0);
  if (!localChanged && !remoteChanged) return 'nothing';
  if (localChanged && !remoteChanged) return 'push';
  if (!localChanged) return 'pull';
  if (lh === remoteHash(remote)) return 'record';
  // Local deleted but remote edited: nothing local to lose, take the remote.
  return local ? 'conflict' : 'pull';
}

export function plan(local: Map<string, Local>, remote: Map<string, Remote>, base: Record<string, Base>): Action[] {
  const ids = new Set([...local.keys(), ...remote.keys(), ...Object.keys(base)]);
  return [...ids].sort().map((id) => ({ id, op: planOne(local.get(id), remote.get(id), base[id]) }));
}

// `<id>-conflict`, then `-conflict-2`..., trimming id so the result stays within the 64-char id limit.
export function conflictId(id: string, taken: Set<string>): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '-conflict' : `-conflict-${n}`;
    const c = id.slice(0, 64 - suffix.length) + suffix;
    if (!taken.has(c)) return c;
  }
}

const readJson = (p: string): any => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e: any) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
function writePrivate(p: string, data: unknown): void {
  fs.mkdirSync(homeDir(), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, p);
}
export const writeConfig = (cfg: { url: string; token: string }) => writePrivate(syncJson(), cfg);

export async function syncOnce(fetchFn: typeof fetch = globalThis.fetch): Promise<Summary> {
  const out: Summary = { pushed: 0, pulled: 0, conflicts: 0, errors: [] };
  const cfg = readJson(syncJson());
  if (!cfg?.url || !cfg?.token) throw new Error(`sync not configured: ${syncJson()} needs { url, token }`);
  const call = (p: string, init?: RequestInit) =>
    fetchFn(cfg.url.replace(/\/+$/, '') + p, { ...init, headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' } });

  const base: Record<string, Base> = readJson(stateJson()) ?? {};
  try {
    const res = await call('/scripts');
    if (!res.ok) throw new Error(`GET /scripts: HTTP ${res.status}`);
    const remote = new Map<string, Remote>(((await res.json()) as { scripts: Remote[] }).scripts.map((r) => [r.id, r]));
    const local = new Map<string, Local>(list().map((s) => [s.id, { code: s.code, enabled: s.enabled }]));
    // Ids that a conflict copy must not reuse: anything local, remote (tombstones too) or already made this run.
    const taken = new Set([...local.keys(), ...remote.keys()]);

    const put = (id: string, body: object, baseRev: number) =>
      call(`/scripts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ...body, baseRev }) });
    const record = (id: string, r: Remote | null | undefined) => {
      if (r) base[id] = { rev: r.rev, hash: remoteHash(r) };
      else delete base[id];
    };
    const takeRemote = (id: string, r: Remote | null | undefined) => {
      if (r && !r.deleted) {
        write(id, r.code);
        setEnabled(id, r.enabled);
      } else remove(id);
      record(id, r);
    };

    const handle = async (id: string, l: Local | undefined, r: Remote | null | undefined, retried: boolean): Promise<void> => {
      const op = planOne(l, r, base[id]);
      if (!r) delete base[id]; // stale base; a successful push records a fresh one
      if (op === 'push') {
        const res = await put(id, l ? { code: l.code, enabled: l.enabled, deleted: false } : { code: '', enabled: true, deleted: true }, r ? (base[id]?.rev ?? 0) : 0);
        const body = (await res.json().catch(() => ({}))) as { script?: Remote | null };
        if (res.ok) {
          record(id, body.script);
          out.pushed++;
        } else if (res.status === 409 && !retried && body.script !== undefined) {
          await handle(id, l, body.script, true); // someone else wrote first: re-plan once, now a conflict
        } else throw new Error(`PUT ${id}: HTTP ${res.status}`);
      } else if (op === 'pull') {
        takeRemote(id, r);
        out.pulled++;
      } else if (op === 'record') record(id, r);
      else if (op === 'conflict') {
        const c = conflictId(id, taken);
        taken.add(c);
        write(c, l!.code); // save the local copy before the remote overwrites it
        setEnabled(c, false);
        takeRemote(id, r);
        out.conflicts++;
        await handle(c, { code: l!.code, enabled: false }, null, true); // pushes as a new script
      }
    };

    for (const { id } of plan(local, remote, base)) {
      try {
        await handle(id, local.get(id), remote.get(id), false);
      } catch (e: any) {
        out.errors.push(`${id}: ${e.message}`);
      }
    }
  } catch (e: any) {
    out.errors.push(e.message);
  } finally {
    writePrivate(stateJson(), base);
  }
  return out;
}
