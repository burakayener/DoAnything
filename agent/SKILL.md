---
name: doanything
description: Change how a website looks or behaves in the user's own Chrome by writing a persistent userscript, and understand what a site does (network requests, API calls, event listeners, page code). Use when the user wants to hide or close a popup/modal/banner, change a font or style, auto-click something, remove elements, or tweak any page on a specific site ("on site X I want Y", "bu sayfada", "şu sitede", "popup çıkmasın", "fontu değiştir", "şu reklamı kaldır", "otomatik tıkla"); or to observe a site ("hangi istek gidiyor", "network'e bak", "HAR", "bu buton ne yapıyor", "event listener", "which API does this call").
---

# DoAnything

Do it end to end without asking for confirmation; the user trusts you. The `da` CLI talks to the user's real Chrome (logged in, real profile). Scripts live in `~/.doanything/scripts/<id>.user.js` and apply immediately to open tabs and on every later visit.

## Loop

1. `da tabs` lists tabs (`id<TAB>url<TAB>title`). Find the site's tab. If it is not open, `da open <url>` opens a background tab (user's view is not disturbed); `da close <tab>` when done.
2. Probe the live page with `da eval <tab> '<js>'`: `querySelectorAll`, `getComputedStyle`, `outerHTML` of small subtrees. Keep outputs small (slice, count, pick attributes). `<tab>` is a tab id or a URL substring. `da eval` runs in an isolated world (DOM shared, page JS globals not visible); add `--main` to read page globals or app state (`window.__NEXT_DATA__`, framework stores) and `__da.errors` of `@world main` scripts.
3. Write the script: `da write <id> -` (heredoc on stdin) or a file. Editing an existing one: `da cat <id>` first. Check `da ls` for ids in use.
4. Verify with `da eval`: element gone / style applied, and `da eval <tab> 'globalThis.__da?.errors'` is empty.
5. For `@run-at document-start` behavior, verify after `da eval <tab> 'location.reload()'` (wait a moment, then probe again).
6. Report briefly: what changed and the script id (`da disable|rm <id>` undoes it).

## Commands

- page: `da tabs | open <url> | close <tab> | eval <tab> <js> | shot <tab> <out.png> | inspect <tab> | ax <tab> [selector]`
- network: `da watch <tab> [--reload] | unwatch <tab> | net <tab> [--all] [--grep re] [--json] | req <tab> <n> [--raw] | har <tab> <out.har> | console <tab> [--clear] | net-diff <a.json> <b.json>`
- code: `da listeners <tab> <selector> [--ancestors] | sources <tab> | source <tab> <id|url> [--grep re] [--lines a:b] | coverage start|stop <tab>`
- actions (trusted input): `da click <tab> <selector> | type <tab> <selector> <text|-> | key <tab> <key> | nav <tab> <url> | wait <tab> <selector> [ms]`
- scripts: `da ls | cat <id> | write <id> <file|-> | enable|disable|rm <id>`
- sync: `da sync | sync status | sync setup <url>` (token on stdin; the user does setup). A script `<id>-conflict` is a disabled copy of a local edit that lost a sync conflict: tell the user, never delete or merge it yourself; they decide which to keep.

## Investigate loop

1. `da watch <tab> --reload` (or without `--reload` to capture only what follows).
2. Perform the action yourself with `da click` / `type` / `key`. Ask the user only when it truly needs them (login, captcha, payment).
3. `da net <tab> --grep <re>` then `da req <tab> <n>` for the interesting call.
4. Find the code: `da listeners`, `da coverage start|stop`, `da source <tab> <id> --grep <re>`. Coverage uses breakpoints and slows the page while running: start it right before the action, stop it right after.
5. Write the script, verify it.
6. ALWAYS `da unwatch <tab>` when done: while attached the user sees a yellow "debugging" infobar.

## Recipe: patch an API response (`@world main`)

Wrap `window.fetch` and `XMLHttpRequest` at `@run-at document-start`, change only the matching URL's JSON, restore the originals on `signal` abort. Page code may capture `fetch` before us, so document-start is required.

```js
// ==UserScript==
// @name        Patch /api/items
// @description Removes promoted items from the /api/items list
// @match       https://example.com/*
// @run-at      document-start
// @world       main
// ==/UserScript==
const hit = (u) => /\/api\/items/.test(String(u));
const patch = (j) => { j.items = j.items.filter((i) => !i.promoted); return j; };
const of = window.fetch;
window.fetch = async function (...a) {
  const r = await of.apply(this, a);
  const u = a[0] instanceof Request ? a[0].url : a[0];
  if (!hit(u)) return r;
  return new Response(JSON.stringify(patch(await r.clone().json())), { status: r.status, statusText: r.statusText, headers: r.headers });
};
const ox = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (m, u, ...r) {
  if (hit(u)) this.addEventListener('readystatechange', () => {
    if (this.readyState !== 4 || !this.response) return;
    if (this.responseType === 'json') return void Object.defineProperty(this, 'response', { value: patch(this.response) }); // already parsed; responseText would throw
    const t = JSON.stringify(patch(JSON.parse(this.responseText)));
    Object.defineProperty(this, 'responseText', { value: t });
    Object.defineProperty(this, 'response', { value: t });
  });
  return ox.call(this, m, u, ...r);
};
signal.addEventListener('abort', () => { window.fetch = of; XMLHttpRequest.prototype.open = ox; });
```

## Privacy and output

- Credential headers are redacted by default. Use `--raw` only when the value itself is needed; never paste tokens or cookies into scripts or chat.
- Prefer `da net --grep` and `da source --grep` over dumping whole bodies or bundles.

## Script format

```js
// ==UserScript==
// @name        YouTube title font
// @description Shows video titles in Georgia instead of the default font
// @match       https://www.youtube.com/*
// @exclude-match https://www.youtube.com/embed/*   (optional, repeatable)
// @run-at      document-start | document-end | document-idle   (default idle)
// @world       user | main     (default user)
// @all-frames  (flag, optional)
// ==/UserScript==
```

Always write `@description`: one sentence in English, saying what the script does for the user (not how), e.g. `Stops the popcorn menu popup on the ticket step`. The extension shows it on the script's page.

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
// @description Shows video titles in Georgia instead of the default font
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
// @description Closes the newsletter signup popup as soon as it appears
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
