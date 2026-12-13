import type { NetSummary } from './netlog.ts';

// method + URL path + sorted query KEYS: values (ids, timestamps) vary between captures.
export function diffKey(s: Pick<NetSummary, 'method' | 'url'>): string {
  try {
    const u = new URL(s.url);
    const keys = [...new Set(u.searchParams.keys())].sort();
    return `${s.method} ${u.origin}${u.pathname}${keys.length ? `?${keys.join('&')}` : ''}`;
  } catch {
    return `${s.method} ${s.url}`;
  }
}

export type NetDiff = { added: string[]; removed: string[]; changed: { key: string; from: string; to: string }[] };

export function diffCaptures(a: NetSummary[], b: NetSummary[]): NetDiff {
  const index = (l: NetSummary[]) => new Map(l.map((s) => [diffKey(s), s]));
  const ma = index(a);
  const mb = index(b);
  const sig = (s: NetSummary) => `${s.status} ${s.type}`;
  const d: NetDiff = { added: [], removed: [], changed: [] };
  for (const [k, s] of mb) {
    const o = ma.get(k);
    if (!o) d.added.push(k);
    else if (sig(o) !== sig(s)) d.changed.push({ key: k, from: sig(o), to: sig(s) });
  }
  for (const k of ma.keys()) if (!mb.has(k)) d.removed.push(k);
  return d;
}

export const formatDiff = (d: NetDiff): string =>
  [...d.added.map((k) => `+ ${k}`), ...d.removed.map((k) => `- ${k}`), ...d.changed.map((c) => `~ ${c.key}  ${c.from} -> ${c.to}`)].join('\n') || 'no differences';
