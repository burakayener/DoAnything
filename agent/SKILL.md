---
name: doanything
description: Change how a website looks or behaves in the user's own Chrome by writing a persistent userscript. Use when the user wants to hide or close a popup/modal/banner, change a font or style, auto-click something, remove elements, or tweak any page on a specific site ("on site X I want Y", "bu sayfada", "şu sitede", "popup çıkmasın", "fontu değiştir", "şu reklamı kaldır", "otomatik tıkla").
---

# DoAnything

Do it end to end without asking for confirmation; the user trusts you. The `da` CLI talks to the user's real Chrome (logged in, real profile). Scripts live in `~/.doanything/scripts/<id>.user.js` and apply immediately to open tabs and on every later visit.

## Loop

1. `da tabs` lists tabs (`id<TAB>url<TAB>title`). Find the site's tab. If it is not open, `da open <url>` opens a background tab (user's view is not disturbed); `da close <tab>` when done.
2. Probe the live page with `da eval <tab> '<js>'`: `querySelectorAll`, `getComputedStyle`, `outerHTML` of small subtrees. Keep outputs small (slice, count, pick attributes). `<tab>` is a tab id or a URL substring.
3. Write the script: `da write <id> -` (heredoc on stdin) or a file. Editing an existing one: `da cat <id>` first. Check `da ls` for ids in use.
4. Verify with `da eval`: element gone / style applied, and `da eval <tab> 'globalThis.__da?.errors'` is empty.
5. For `@run-at document-start` behavior, verify after `da eval <tab> 'location.reload()'` (wait a moment, then probe again).
6. Report briefly: what changed and the script id (`da disable|rm <id>` undoes it).

## Script format

```js
// ==UserScript==
// @name        YouTube title font
// @match       https://www.youtube.com/*
// @exclude-match https://www.youtube.com/embed/*   (optional, repeatable)
// @run-at      document-start | document-end | document-idle   (default idle)
// @world       user | main     (default user)
// @all-frames  (flag, optional)
// ==/UserScript==
```

Id = file name without `.user.js`: `[a-z0-9-]+`, not starting with `_`. One file per site+feature, e.g. `youtube-title-font`. The body runs in a wrapper that provides `signal` (an AbortSignal, aborted when the script is updated, disabled or removed).

## Rules

- Prefer CSS: zero runtime cost. At document-start append the `<style>` to `document.documentElement` (`head` may not exist yet).
- Everything that listens, observes or times must be bound to `signal`: `addEventListener(type, fn, { signal })`, `signal.addEventListener('abort', () => observer.disconnect())`.
- MutationObserver on the narrowest stable container, not `document` when avoidable; keep observing for elements that can come back (modals on every SPA step); disconnect on abort, and after the first success only for one-shot elements.
- No `setInterval` polling. No network requests, no remote code.
- Robust selectors: aria/role/text/data attributes over hashed class names.
- `@world main` only when page JS itself must be patched; otherwise the default isolated world.

## Examples

YouTube title font (CSS):

```js
// ==UserScript==
// @name        YouTube title font
// @match       https://www.youtube.com/*
// @run-at      document-start
// ==/UserScript==
const s = document.createElement('style');
s.textContent = 'h1.ytd-watch-metadata, #video-title { font-family: Georgia, serif !important; }';
document.documentElement.append(s);
signal.addEventListener('abort', () => s.remove());
```

Modal auto-dismiss (recurring: stays observing, cheap callback that returns early, disconnects only on abort):

```js
// ==UserScript==
// @name        Example newsletter modal
// @match       https://example.com/*
// ==/UserScript==
const kill = () => {
  const m = document.querySelector('[role="dialog"]');
  if (!m) return;
  const no = [...m.querySelectorAll('button')].find((b) => /^(no|no thanks|hayır)$/i.test(b.textContent.trim()));
  no ? no.click() : m.remove();
  document.body.style.overflow = '';
};
kill();
const mo = new MutationObserver(() => kill());
mo.observe(document.body, { childList: true, subtree: true }); // narrow to the modal's container when you can
signal.addEventListener('abort', () => mo.disconnect());
```

## Troubleshooting

- "host is not running": Chrome is closed or the extension is not installed/enabled.
- Script written but not applying: the extension's "Allow User Scripts" toggle is off (chrome://extensions, extension details). Check the popup status.
- `da shot <tab> <out.png>` only works for the visible (active) tab of a window.
