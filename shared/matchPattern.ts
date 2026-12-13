// Chrome match patterns -> URL test. Used to find open tabs for a script and to filter excludes.
const cache = new Map<string, ((url: string) => boolean) | null>();

function compile(pattern: string): ((url: string) => boolean) | null {
  if (pattern === '<all_urls>') {
    return (url) => /^(https?|file|ftp|wss?):/i.test(url);
  }
  const m = /^(\*|https?|file|ftp|wss?):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!m) return null;
  const [, scheme, host, path] = m as unknown as [string, string, string, string];
  const pathRe = new RegExp('^' + path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  return (url) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    const s = u.protocol.slice(0, -1);
    if (scheme === '*' ? s !== 'http' && s !== 'https' : s !== scheme) return false;
    if (scheme !== 'file' && host !== '*') {
      const h = u.hostname;
      if (host.startsWith('*.')) {
        const base = host.slice(2);
        if (h !== base && !h.endsWith('.' + base)) return false;
      } else if (h !== host) return false;
    }
    return pathRe.test(u.pathname + u.search);
  };
}

export function matchPattern(pattern: string, url: string): boolean {
  let f = cache.get(pattern);
  if (f === undefined) cache.set(pattern, (f = compile(pattern)));
  return f ? f(url) : false;
}

export function matchesAny(patterns: string[], url: string): boolean {
  return patterns.some((p) => matchPattern(p, url));
}

// Chrome's include/exclude globs: `*` is any run of characters, `?` one, against the whole URL.
export function globMatch(glob: string, url: string): boolean {
  return new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(url);
}

type Where = { matches: string[]; excludeMatches: string[]; includeGlobs?: string[]; excludeGlobs?: string[] };
// Does a script run on this URL? The same rule Chrome applies: a match, the include globs if any, and no exclude.
export function runsAt(s: Where, url: string): boolean {
  if (!matchesAny(s.matches, url) || matchesAny(s.excludeMatches, url)) return false;
  if (s.includeGlobs?.length && !s.includeGlobs.some((g) => globMatch(g, url))) return false;
  return !s.excludeGlobs?.some((g) => globMatch(g, url));
}

// ---- site scoping (manager and popup) ----
// The sites a person reads: a script narrowed by @include globs shows the globs, not "every site".
export const shownSites = <T extends Where>(s: T): T => (s.includeGlobs?.length ? { ...s, matches: s.includeGlobs } : s);
export const ALL_SITES = '*://*/*';
export const isValidPattern = (p: string) => compile(p) !== null;

type Parts = { scheme: string; host: string; path: string };
function parts(p: string): Parts | null {
  if (p === '<all_urls>') return { scheme: '<all>', host: '*', path: '/*' };
  const m = /^(\*|https?|file|ftp|wss?):\/\/([^/]*)(\/.*)$/.exec(p);
  return m ? { scheme: m[1]!, host: m[2]!, path: m[3]! } : null;
}

// "news.site.com", "https://news.site.com/a" or a full pattern -> a match pattern, or null.
export function toPattern(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  // A pasted URL means its site; only text with a wildcard is taken as a pattern.
  if (s === '<all_urls>' || (s.includes('://') && s.includes('*'))) return isValidPattern(s) ? s : null;
  let host: string;
  try {
    host = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`).hostname;
  } catch {
    return null;
  }
  return /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(host) && host.includes('.') ? `*://${host}/*` : null;
}

export const isEverySite = (p: string) => parts(p)?.host === '*';

// What a person reads: "every site", "news.site.com", "*.site.com/watch*".
export function siteLabel(p: string): string {
  const x = parts(p);
  if (!x) return p;
  if (x.host === '*' || x.scheme === 'file') return x.scheme === 'file' ? 'local files' : 'every site';
  return x.path === '/*' ? x.host : x.host + x.path;
}

// Does host pattern `a` cover every host `b` can match?
function hostCovers(a: string, b: string): boolean {
  if (a === '*') return true;
  if (b === '*') return false;
  const base = (h: string) => (h.startsWith('*.') ? h.slice(2) : h);
  if (!a.startsWith('*.')) return a === b;
  return base(b) === base(a) || base(b).endsWith('.' + base(a));
}
const schemesMeet = (a: string, b: string) =>
  a === '<all>' || b === '<all>' || a === b || (a === '*' && /^https?$/.test(b)) || (b === '*' && /^https?$/.test(a));

// shortcut: paths are treated as always overlapping; fine for site-level conflicts, upgrade if scripts split one site by path.
export function patternsOverlap(a: string, b: string): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y || !schemesMeet(x.scheme, y.scheme)) return false;
  return x.scheme === 'file' || y.scheme === 'file' || hostCovers(x.host, y.host) || hostCovers(y.host, x.host);
}

// Would a script with these rules run somewhere inside `pattern`? An exclude only counts when it covers the whole site.
export function runsOn(s: { matches: string[]; excludeMatches: string[] }, pattern: string): boolean {
  const p = parts(pattern);
  if (!p || !s.matches.some((m) => patternsOverlap(m, pattern))) return false;
  return !s.excludeMatches.some((e) => {
    const x = parts(e);
    return !!x && x.path === '/*' && hostCovers(x.host, p.host) && schemesMeet(x.scheme, p.scheme);
  });
}

type Rules = { matches: string[]; excludeMatches: string[] };
// The sites two scripts both run on: for each overlapping pair, the narrower pattern.
export function sharedSites(a: Rules, b: Rules): string[] {
  const out = new Set<string>();
  for (const x of a.matches)
    for (const y of b.matches) {
      if (!patternsOverlap(x, y)) continue;
      const narrow = hostCovers(parts(x)!.host, parts(y)!.host) ? y : x;
      if (runsOn(a, narrow) && runsOn(b, narrow)) out.add(narrow);
    }
  return [...out];
}
