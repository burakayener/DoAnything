import { EVAL_RESULT_CAP } from './protocol.ts';
import type { ScriptFile } from './protocol.ts';
import { parseHeader, wrapScript } from './userscript.ts';
import type { RunAt, World } from './userscript.ts';

export type Reg = {
  id: string;
  matches: string[];
  excludeMatches: string[];
  includeGlobs: string[];
  excludeGlobs: string[];
  runAt: RunAt;
  world: World;
  allFrames: boolean;
  js: { code: string }[];
};
export type ScriptInfo = {
  id: string; name: string; description?: string; enabled: boolean; code: string;
  matches: string[]; excludeMatches: string[]; includeGlobs?: string[]; excludeGlobs?: string[]; error?: string;
};
export type Status = { connected: boolean; lastError: string | null; userScriptsAvailable: boolean; scripts: ScriptInfo[] };

// Collects `scripts` messages; returns the full list when the final (non-partial) one arrives.
export function createPushMerger() {
  let acc = new Map<string, ScriptFile>();
  return (push: { scripts: ScriptFile[]; partial?: boolean }): ScriptFile[] | null => {
    for (const s of push.scripts) acc.set(s.id, s);
    if (push.partial) return null;
    const all = [...acc.values()];
    acc = new Map();
    return all;
  };
}

export function buildState(files: ScriptFile[]): { regs: Reg[]; infos: ScriptInfo[] } {
  const regs: Reg[] = [];
  const infos: ScriptInfo[] = [];
  for (const f of files) {
    const p = parseHeader(f.code);
    if (!p.ok) {
      infos.push({ id: f.id, name: f.id, enabled: f.enabled, code: f.code, matches: [], excludeMatches: [], error: p.error });
      continue;
    }
    const m = p.meta;
    infos.push({
      id: f.id, name: m.name || f.id, description: m.description || undefined, enabled: f.enabled, code: f.code,
      matches: m.matches, excludeMatches: m.excludeMatches, includeGlobs: m.includeGlobs, excludeGlobs: m.excludeGlobs,
    });
    if (f.enabled) {
      regs.push({
        id: f.id,
        matches: m.matches,
        excludeMatches: m.excludeMatches,
        includeGlobs: m.includeGlobs,
        excludeGlobs: m.excludeGlobs,
        runAt: m.runAt,
        world: m.world,
        allFrames: m.allFrames,
        js: [{ code: wrapScript(f.id, f.code) }],
      });
    }
  }
  return { regs, infos };
}

const key = (r: Reg) =>
  JSON.stringify([r.matches, r.excludeMatches ?? [], r.includeGlobs ?? [], r.excludeGlobs ?? [], r.runAt ?? 'document_idle', r.world ?? 'USER_SCRIPT', !!r.allFrames, r.js?.map((j) => j.code)]);

// chrome.userScripts.getScripts() omits empty/default fields (e.g. excludeMatches, allFrames).
const normalize = (r: Reg): Reg => ({ ...r, excludeMatches: r.excludeMatches ?? [], includeGlobs: r.includeGlobs ?? [], excludeGlobs: r.excludeGlobs ?? [], allFrames: !!r.allFrames, runAt: r.runAt ?? 'document_idle', world: r.world ?? 'USER_SCRIPT' });

export function diffRegs(desired: Reg[], rawCurrent: Reg[]) {
  const current = rawCurrent.map(normalize);
  const cur = new Map(current.map((r) => [r.id, r]));
  const want = new Set(desired.map((r) => r.id));
  const add: Reg[] = [];
  const update: { old: Reg; next: Reg }[] = [];
  for (const r of desired) {
    const old = cur.get(r.id);
    if (!old) add.push(r);
    else if (key(old) !== key(r)) update.push({ old, next: r });
  }
  const remove = current.filter((r) => !want.has(r.id));
  return { add, update, remove };
}

export function capResult(value: unknown, cap = EVAL_RESULT_CAP): unknown {
  const s = JSON.stringify(value);
  if (s === undefined) return null;
  if (s.length <= cap) return value;
  return `${s.slice(0, cap)}...[truncated: result was ${s.length} chars, cap ${cap}]`;
}
