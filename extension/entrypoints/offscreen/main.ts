// GM_download files are fetched here with no redirect followed, as GM_xmlhttpRequest is, and handed to
// chrome.downloads as a blob URL: chrome.downloads would follow a redirect to a host @connect never allowed,
// and the service worker cannot make a blob URL.

// The worker awaits this answer, and Chrome stops a worker that waits over 5 minutes on one call.
// shortcut: a file that takes longer to arrive fails with a clear error; hand the download off without awaiting if big slow files matter.
const FETCH_MS = 4 * 60_000;
// Freed by the worker when the download ends; this is only for a worker that died before it could ask.
const ORPHAN_MS = 60 * 60_000;

// filename*=UTF-8''a%20b.zip or filename="a b.zip"
function dispositionName(h: string | null): string {
  const m = /filename\*\s*=\s*(?:[\w-]+'[^']*')?([^;]+)|filename\s*=\s*"?([^";]+)"?/i.exec(h ?? '');
  if (!m) return '';
  try {
    return m[1] ? decodeURIComponent(m[1].trim()) : m[2]!.trim();
  } catch {
    return m[2]?.trim() ?? '';
  }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (m?.op === 'offscreen:revoke') {
    URL.revokeObjectURL(String(m.url));
    return false;
  }
  if (m?.op !== 'offscreen:fetch') return false;
  fetch(String(m.url), { credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(FETCH_MS) })
    .catch((e) => {
      throw new Error(e?.name === 'TimeoutError' ? `took over ${FETCH_MS / 60_000} minutes` : `request failed (redirects are not followed): ${e instanceof Error ? e.message : e}`);
    })
    .then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      setTimeout(() => URL.revokeObjectURL(url), ORPHAN_MS);
      reply({ url, name: dispositionName(r.headers.get('content-disposition')) });
    })
    .catch((e) => reply({ error: e?.name === 'TimeoutError' ? `took over ${FETCH_MS / 60_000} minutes` : e instanceof Error ? e.message : String(e) }));
  return true;
});
