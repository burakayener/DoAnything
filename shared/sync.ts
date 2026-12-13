import { EVAL_RESULT_CAP } from './protocol.ts';
import type { ScriptFile } from './protocol.ts';
import { GM_NAMES, gmRuntime } from './gm.ts';
import { runsHere } from './matchPattern.ts';
import { needsExtension, parseHeader, wrapScript } from './userscript.ts';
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
  worldId?: string;
  js: { code: string }[];
};
export type ScriptInfo = {
  id: string; name: string; description?: string; enabled: boolean; code: string;
  matches: string[]; excludeMatches: string[]; includeGlobs?: string[]; excludeGlobs?: string[]; includeRegexes?: string[]; excludeRegexes?: string[]; anyOf?: boolean; grants?: string[]; error?: string;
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

// `token(id)`: the secret a granted script proves itself with (background.ts). Only scripts with @grant get the GM runtime.
export function buildState(files: ScriptFile[], token: (id: string) => string = () => ''): { regs: Reg[]; infos: ScriptInfo[] } {
  const regs: Reg[] = [];
  const infos: ScriptInfo[] = [];
  for (const f of files) {
    const p = parseHeader(f.code);
    if (!p.ok || f.error) {
      const m = p.ok ? p.meta : null;
      infos.push({ id: f.id, name: m?.name || f.id, enabled: f.enabled, code: f.code, matches: m?.matches ?? [], excludeMatches: m?.excludeMatches ?? [], error: p.ok ? f.error : p.error });
      continue;
    }
    const m = p.meta;
    const ext = needsExtension(m);
    const gm = m.grants.length
      ? {
          names: GM_NAMES,
          runtime: `(${gmRuntime})(${JSON.stringify({
            id: f.id,
            token: ext ? token(f.id) : '',
            grants: m.grants,
            resources: f.resources ?? {},
            info: {
              scriptHandler: 'DoAnything',
              script: { name: m.name, namespace: m.namespace, version: m.version, description: m.description, matches: m.matches, includes: [...m.includeGlobs, ...m.includeRegexes], excludes: [...m.excludeGlobs, ...m.excludeRegexes], grant: m.grants, resources: m.resources },
            },
          })}, signal)`,
        }
      : undefined;
    infos.push({
      id: f.id, name: m.name || f.id, description: m.description || undefined, enabled: f.enabled, code: f.code,
      matches: m.matches, excludeMatches: m.excludeMatches, includeGlobs: m.includeGlobs, excludeGlobs: m.excludeGlobs, includeRegexes: m.includeRegexes, excludeRegexes: m.excludeRegexes, anyOf: m.anyOf, grants: m.grants,
    });
    if (f.enabled) {
      // Regexes and @match-or-@include cannot be narrowed by Chrome: register broadly, the wrapper decides.
      const broad = m.anyOf || m.excludeRegexes.length > 0;
      const where = broad ? { matches: m.matches, excludeMatches: m.excludeMatches, includeGlobs: m.includeGlobs, excludeGlobs: m.excludeGlobs, includeRegexes: m.includeRegexes, excludeRegexes: m.excludeRegexes, anyOf: m.anyOf } : undefined;
      // shortcut: a gated @require runs through indirect eval, so a page CSP without unsafe-eval blocks it in @world main; upgrade if that bites.
      const gated = (code: string) => (where ? `if ((${runsHere})(${JSON.stringify(where)}, location.href)) (0, eval)(${JSON.stringify(code)});` : code);
      regs.push({
        id: f.id,
        matches: broad ? ['*://*/*'] : m.matches,
        excludeMatches: m.excludeMatches,
        includeGlobs: broad ? [] : m.includeGlobs,
        excludeGlobs: broad ? [] : m.excludeGlobs,
        runAt: m.runAt,
        world: m.world,
        allFrames: m.allFrames,
        // Its own world: other scripts cannot patch its chrome.runtime or read its token.
        ...(ext ? { worldId: f.id } : {}),
        js: [...(f.requires ?? []).map((code) => ({ code: gated(code) })), { code: wrapScript(f.id, f.code, gm, where) }],
      });
    }
  }
  return { regs, infos };
}

const key = (r: Reg) =>
  JSON.stringify([r.matches, r.excludeMatches ?? [], r.includeGlobs ?? [], r.excludeGlobs ?? [], r.runAt ?? 'document_idle', r.world ?? 'USER_SCRIPT', r.worldId ?? '', !!r.allFrames, r.js?.map((j) => j.code)]);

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
