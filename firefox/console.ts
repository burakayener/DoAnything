import { CONSOLE_MAX, type ConsoleEntry } from '../shared/consolelog.ts';

type P = any;
const LINE_BASE = 1; // BiDi lineNumber is 0-based (verified on Zen)
const LEVEL: Record<string, string> = { warn: 'warn', error: 'error', debug: 'debug', info: 'info' };

// null for events that are not log.entryAdded
export function toConsoleEntry(method: string, p: P): ConsoleEntry | null {
  if (method !== 'log.entryAdded' || !p || typeof p !== 'object') return null;
  const js = p.type === 'javascript';
  const base = String(p.text ?? '');
  const level = js ? 'error' : p.method === 'log' ? 'log' : LEVEL[p.level] ?? 'log';
  const f = p.stackTrace?.callFrames?.[0];
  const line = typeof f?.lineNumber === 'number' ? f.lineNumber : undefined;
  return { level, text: js ? `Uncaught ${base}` : base, ...(typeof f?.url === 'string' && f.url ? { url: f.url, line: (line ?? 0) + LINE_BASE } : {}) };
}

export function createBidiConsole(max = CONSOLE_MAX) {
  let list: ConsoleEntry[] = [];
  return {
    handle(method: string, params: P) {
      const e = toConsoleEntry(method, params);
      if (e) (list.push(e), list.length > max && list.shift());
    },
    entries: () => list.slice(),
    clear: () => void (list = []),
  };
}
