export type RunAt = 'document_start' | 'document_end' | 'document_idle';
export type World = 'USER_SCRIPT' | 'MAIN';
export type Meta = {
  name: string;
  matches: string[];
  excludeMatches: string[];
  runAt: RunAt;
  world: World;
  allFrames: boolean;
};
export type ParseResult = { ok: true; meta: Meta } | { ok: false; error: string };

const RUN_AT: Record<string, RunAt> = {
  'document-start': 'document_start',
  document_start: 'document_start',
  'document-end': 'document_end',
  document_end: 'document_end',
  'document-idle': 'document_idle',
  document_idle: 'document_idle',
};
const WORLD: Record<string, World> = { user: 'USER_SCRIPT', main: 'MAIN' };

export function parseHeader(code: string): ParseResult {
  const m = /^\s*\/\/ ==UserScript==[ \t]*\r?\n([\s\S]*?)^[ \t]*\/\/ ==\/UserScript==/m.exec(code);
  if (!m) return { ok: false, error: 'missing // ==UserScript== header' };
  const meta: Meta = { name: '', matches: [], excludeMatches: [], runAt: 'document_idle', world: 'USER_SCRIPT', allFrames: false };
  for (const line of m[1]!.split(/\r?\n/)) {
    const k = /^\s*\/\/\s*@(\S+)(?:\s+(.*?))?\s*$/.exec(line);
    if (!k) continue;
    const key = k[1]!;
    const val = k[2] ?? '';
    if (key === 'name') meta.name = val;
    else if (key === 'match') val && meta.matches.push(val);
    else if (key === 'exclude-match') val && meta.excludeMatches.push(val);
    else if (key === 'all-frames') meta.allFrames = val !== 'false';
    else if (key === 'run-at') {
      const r = RUN_AT[val];
      if (!r) return { ok: false, error: `unknown @run-at value: ${val}` };
      meta.runAt = r;
    } else if (key === 'world') {
      const w = WORLD[val];
      if (!w) return { ok: false, error: `unknown @world value: ${val}` };
      meta.world = w;
    }
  }
  if (!meta.matches.length) return { ok: false, error: 'no @match given' };
  return { ok: true, meta };
}

export function isValidId(id: string): boolean {
  return id.length <= 64 && /^[a-z0-9][a-z0-9-]*$/.test(id);
}

export function wrapScript(id: string, body: string): string {
  const ID = JSON.stringify(id);
  return `(() => { const g = (globalThis.__da ??= { ac: {}, errors: {} });
  g.ac[${ID}]?.abort(); const signal = (g.ac[${ID}] = new AbortController()).signal;
  delete g.errors[${ID}];
  try {
${body}
  } catch (e) { g.errors[${ID}] = String(e?.stack ?? e); console.error('[da]', ${ID}, e); } })();`;
}

export function abortSnippet(id: string): string {
  return `globalThis.__da?.ac[${JSON.stringify(id)}]?.abort()`;
}
