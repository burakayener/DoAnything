export type RunAt = 'document_start' | 'document_end' | 'document_idle';
export type World = 'USER_SCRIPT' | 'MAIN';
export type Meta = {
  name: string;
  description: string;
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
  const meta: Meta = { name: '', description: '', matches: [], excludeMatches: [], runAt: 'document_idle', world: 'USER_SCRIPT', allFrames: false };
  for (const line of m[1]!.split(/\r?\n/)) {
    const k = /^\s*\/\/\s*@(\S+)(?:\s+(.*?))?\s*$/.exec(line);
    if (!k) continue;
    const key = k[1]!;
    const val = k[2] ?? '';
    if (key === 'name') meta.name = val;
    else if (key === 'description') meta.description = val;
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

const HEADER = /^(\s*\/\/ ==UserScript==[ \t]*\r?\n)([\s\S]*?)(^[ \t]*\/\/ ==\/UserScript==)/m;
const line = (k: string, v: string) => `// @${k}`.padEnd(15) + ' ' + v;

// The @match / @exclude-match lines as written, even when the header is otherwise invalid; null without a header.
export function readSites(code: string): { matches: string[]; excludes: string[] } | null {
  const h = HEADER.exec(code);
  if (!h) return null;
  const get = (k: string) => [...h[2]!.matchAll(new RegExp(`^\\s*//\\s*@${k}\\s+(\\S+)`, 'gm'))].map((m) => m[1]!);
  return { matches: get('match'), excludes: get('exclude-match') };
}

// Rewrites @name, @description and/or the site lines in place (an empty description drops its line); the rest of the header and the body are untouched.
export function writeHeader(code: string, patch: { name?: string; description?: string; matches?: string[]; excludes?: string[] }): string {
  const h = HEADER.exec(code);
  if (!h) return code;
  const nl = h[1]!.endsWith('\r\n') ? '\r\n' : '\n';
  let lines = h[2]!.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const is = (k: string) => (l: string) => new RegExp(`^\\s*//\\s*@${k}(\\s|$)`).test(l);
  if (patch.name !== undefined) {
    const i = lines.findIndex(is('name'));
    if (i >= 0) lines[i] = line('name', patch.name);
    else lines.unshift(line('name', patch.name));
  }
  if (patch.description !== undefined) {
    const i = lines.findIndex(is('description'));
    const d = patch.description.replace(/[\r\n]+/g, ' ');
    if (i >= 0) d ? (lines[i] = line('description', d)) : lines.splice(i, 1);
    else if (d) lines.splice(lines.findIndex(is('name')) + 1, 0, line('description', d));
  }
  if (patch.matches || patch.excludes) {
    const cur = readSites(code)!;
    const sites = [
      ...(patch.matches ?? cur.matches).map((m) => line('match', m)),
      ...(patch.excludes ?? cur.excludes).map((m) => line('exclude-match', m)),
    ];
    const first = lines.findIndex((l) => is('match')(l) || is('exclude-match')(l));
    const at = first >= 0 ? first : lines.findIndex(is('name')) + 1;
    lines = lines.filter((l) => !is('match')(l) && !is('exclude-match')(l));
    lines.splice(Math.min(at, lines.length), 0, ...sites);
  }
  return code.slice(0, h.index) + h[1] + lines.map((l) => l + nl).join('') + h[3] + code.slice(h.index + h[0].length);
}

// "Hide the cookie banner!" -> "hide-the-cookie-banner"
export const slugify = (s: string) =>
  s.toLocaleLowerCase('en').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
