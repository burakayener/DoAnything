// ==UserScript==
// @name        YouTube download (SABR)
// @description Adds a Download button next to Share that saves the whole video, or just a part of it, as MP4/M4A, fetched through YouTube's own SABR streaming protocol from inside the page
// @match       https://www.youtube.com/*
// @run-at      document-start
// @world       main
// @require     lib/youtube-sabr/style.js
// @require     lib/youtube-sabr/ui.js
// @require     lib/youtube-sabr/sabr.js
// @require     lib/youtube-sabr/mp4.js
// ==/UserScript==

// Talks only to youtube.com and googlevideo.com (YouTube's own SABR requests, the same ones its player makes); the part picker shows
// YouTube's own storyboard previews from i.ytimg.com. No third-party sites.

// shortcut: SABR needs the page's own first fetch (see lib/youtube-sabr/sabr.js; an XHR one would be missed) and sends the player's PO token,
// if it had one; when YouTube changes the protocol, compare with the googlevideo package's SabrStream.

// ---------- mount ----------
// The fetch hook (sabr.js) is live from document-start; the page's elements only exist later.
const mo = new MutationObserver(ensure); // returns at once while the right button is in place
const mount = () => {
  ensure();
  mo.observe(document.querySelector('ytd-app') || document.body, { childList: true, subtree: true });
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal });
else mount();
document.addEventListener('yt-navigate-start', () => dlg?.dataset.view === 'form' && dlg.close(), { signal });
signal.addEventListener('abort', () => { mo.disconnect(); wrap?.remove(); dlg?.remove(); css.remove(); });
