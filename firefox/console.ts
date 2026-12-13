import { CONSOLE_MAX, type ConsoleEntry } from '../shared/consolelog.ts';

type P = any;
const LINE_BASE = 1; // BiDi lineNumber is 0-based (verified on Zen)
const LEVEL: Record<string, string> = { warn: 'warn', error: 'error', debug: 'debug', info: 'info' };

const PREVIEW_PROPS = 5; // V8 object preview limit
const PREVIEW_ITEMS = 100; // V8 array preview limit
const STR_CAP = 100;
const arr = (v: P): P[] => (Array.isArray(v?.value) ? v.value : []);

// BiDi RemoteValue -> the text shared/consolelog.ts gives for a CDP RemoteObject: shallow preview, nested values by description.
function leaf(v: P): string {
  switch (v?.type) {
    case 'string': return JSON.stringify(String(v.value).length > STR_CAP ? `${String(v.value).slice(0, STR_CAP)}…` : String(v.value));
    case 'null': case 'undefined': return v.type;
    case 'bigint': return `${v.value}n`;
    case 'function': return 'ƒ';
    case 'array': return `Array(${arr(v).length})`;
    case 'object': return 'Object';
    case 'map': return `Map(${arr(v).length})`;
    case 'set': return `Set(${arr(v).length})`;
    case 'number': case 'boolean': case 'date': return String(v.value);
    case 'regexp': return `/${v.value?.pattern}/${v.value?.flags ?? ''}`;
    default: return String(v?.type ?? 'unknown');
  }
}
const list = (items: string[], total: number, max: number) => (total > max ? [...items, '…'] : items).join(', ');
const key = (k: P) => (typeof k === 'string' ? k : leaf(k));

export function formatBidiValue(v: P, text = ''): string {
  if (!v || typeof v !== 'object') return '';
  if (v.type === 'string') return String(v.value ?? '');
  if (v.type === 'error') return text || 'Error';
  const a = arr(v);
  if (v.type === 'array') return `Array(${a.length}) [${list(a.slice(0, PREVIEW_ITEMS).map(leaf), a.length, PREVIEW_ITEMS)}]`;
  if (v.type === 'object') return `{${list(a.slice(0, PREVIEW_PROPS).map((e) => `${key(e?.[0])}: ${leaf(e?.[1])}`), a.length, PREVIEW_PROPS)}}`;
  if (v.type === 'map') return `Map(${a.length}) {${list(a.slice(0, PREVIEW_PROPS).map((e) => `${leaf(e?.[0])} => ${leaf(e?.[1])}`), a.length, PREVIEW_PROPS)}}`;
  if (v.type === 'set') return `Set(${a.length}) {${list(a.slice(0, PREVIEW_PROPS).map(leaf), a.length, PREVIEW_PROPS)}}`;
  return leaf(v);
}

// null for events that are not log.entryAdded
export function toConsoleEntry(method: string, p: P): ConsoleEntry | null {
  if (method !== 'log.entryAdded' || !p || typeof p !== 'object') return null;
  const js = p.type === 'javascript';
  const args = Array.isArray(p.args) ? p.args : [];
  const base = !js && args.length ? args.map((a: P) => formatBidiValue(a, args.length === 1 ? String(p.text ?? '') : '')).join(' ') : String(p.text ?? '');
  const level = js ? 'error' : p.method === 'log' ? 'log' : LEVEL[p.level] ?? 'log';
  const f = p.stackTrace?.callFrames?.[0];
  const line = typeof f?.lineNumber === 'number' ? f.lineNumber : undefined;
  // CORS/network errors are javascript logs without a stack; real uncaught exceptions have one
  return { level, text: js && f ? `Uncaught ${base}` : base, ...(typeof f?.url === 'string' && f.url ? { url: f.url, line: (line ?? 0) + LINE_BASE } : {}) };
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
