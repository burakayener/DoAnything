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
