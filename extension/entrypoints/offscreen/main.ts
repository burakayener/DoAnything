// Chrome only: see lib/gmfetch.ts.
import { blobUrlFromB64, fetchBlobUrl } from '../../lib/gmfetch.ts';
import { errMsg } from '../../../shared/error.ts';

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (m?.op === 'offscreen:revoke') {
    URL.revokeObjectURL(String(m.url));
    return false;
  }
  if (m?.op === 'offscreen:blob') {
    try {
      reply({ url: blobUrlFromB64(String(m.b64), String(m.mime)) });
    } catch (e) {
      reply({ error: errMsg(e) });
    }
    return false;
  }
  if (m?.op !== 'offscreen:fetch') return false;
  fetchBlobUrl(String(m.url)).then(reply, (e) => reply({ error: errMsg(e) }));
  return true;
});
