export type Headers = Record<string, string>;

const EXACT = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'x-csrf-token', 'api-key', 'apikey', 'x-goog-api-key', 'ocp-apim-subscription-key', 'x-functions-key', 'x-rapidapi-key', 'sec-websocket-protocol']);
// no 'credential'/'key': they hit access-control-allow-credentials, keep-alive-style public headers
const SUBSTR = ['token', 'secret', 'session', 'auth', 'password', 'signature', 'jwt', 'api-key', 'api_key', 'apikey'];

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

const PARAM_EXACT = new Set(['code', 'key', 'sig', 'sid', 'otp', 'pwd', 'passwd', 'assertion', 'x-goog-api-key']);
const PARAM_SUBSTR = ['token', 'secret', 'session', 'auth', 'password', 'signature', 'credential', 'jwt', 'api-key', 'api_key', 'apikey'];
export const isSensitiveParam = (name: string) => {
  const n = name.toLowerCase();
  return PARAM_EXACT.has(n) || PARAM_SUBSTR.some((s) => n.includes(s));
};

// Masks values of sensitive query/fragment params, keeps the rest of the URL as is. Text-based so relative/odd URLs never throw.
export function redactUrl(url: string, raw = false): string {
  if (raw || !url) return url;
  return String(url).replace(/([?&#;])([^=&#;\s]+)=([^&#;\s]*)/g, (m, sep: string, name: string, val: string) => {
    let n = name;
    try { n = decodeURIComponent(name); } catch {}
    return isSensitiveParam(n) ? `${sep}${name}=<redacted ${val.length} chars>` : m;
  });
}
