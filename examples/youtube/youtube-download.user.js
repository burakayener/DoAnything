// ==UserScript==
// @name        YouTube download
// @description Adds a Download button next to Share that saves the whole video, or just a part of it, to your computer as MP4/M4A
// @match       https://www.youtube.com/*
// @world       main
// @require     lib/youtube/style.js
// @require     lib/youtube/ui.js
// @require     lib/youtube/visionos.js
// @require     lib/youtube/mp4.js
// ==/UserScript==

// Talks only to youtube.com (its own player API) and googlevideo.com (the video files); the part picker shows
// YouTube's own storyboard previews from i.ytimg.com. No third-party sites.

// shortcut: VISIONOS needs no PO token as of 2026-12 (see lib/youtube/visionos.js).

// The files: style.js (the CSS), ui.js (the button, the dialog, the part picker), visionos.js (the media, through the VISIONOS
// client) and mp4.js (joins the pieces into one MP4). DoAnything runs them in this order in one scope, then this file, which
// only mounts the button and cleans up. Start reading at ui.js; examples/youtube/README.md explains the two ways to get the media.

// ---------- mount ----------
ensure();
const mo = new MutationObserver(ensure); // returns at once while the right button is in place
mo.observe(document.querySelector('ytd-app') || document.body, { childList: true, subtree: true });
document.addEventListener('yt-navigate-start', () => dlg?.dataset.view === 'form' && dlg.close(), { signal });
signal.addEventListener('abort', () => { mo.disconnect(); wrap?.remove(); dlg?.remove(); css.remove(); });
