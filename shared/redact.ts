export type Headers = Record<string, string>;

const EXACT = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'x-csrf-token']);
const SUBSTR = ['token', 'secret', 'session', 'auth'];

export function isSensitiveHeader(name: string): boolean {
  const n = name.toLowerCase();
  return EXACT.has(n) || SUBSTR.some((s) => n.includes(s));
}

// `raw` disables redaction (da --raw).
export function redactHeaders(headers: Headers | undefined, raw = false): Headers {
  const out: Headers = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    out[k] = !raw && isSensitiveHeader(k) ? `<redacted ${String(v).length} chars>` : String(v);
  }
  return out;
}
