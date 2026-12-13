# DoAnything phase 2: DevTools-level inspection (CDP)

Goal: everything REA's browser tooling can observe, the agent can get through `da`,
so the user never exports HAR files or opens DevTools for the agent again.
Phase 1 (docs/PLAN.md) is done; its **Shared rules** still apply in full.

## Mechanism

`chrome.debugger` (CDP 1.3) from the background worker. Add the `debugger` permission.
Chrome shows an infobar while attached; so attachment is per tab and short-lived:

- One `CdpSession` per tab (extension/lib/cdp.ts): attach on first use, `sendCommand`
  wrapper with timeout, event fan-out, `lastUsed`.
- Detach when: `da unwatch`; idle 2 min (one-shot use) or 15 min (watching, no new
  request from `da`); tab closed (`tabs.onRemoved`); `chrome.debugger.onDetach`
  (user pressed Cancel on the infobar, navigation to chrome://, DevTools conflict).
  Every detach clears timers, listeners and buffers for that tab.
- Attach failures (chrome:// pages, other extensions) return a clear error.

## Commands (all through the existing socket → host → extension path)

Network / console (needs `watch`):
- `da watch <tab> [--reload]` – attach, `Network.enable` (maxTotalBufferSize 20 MB,
  maxResourceBufferSize 2 MB), `Runtime.enable`, `Log.enable`; `--reload` reloads so
  initial requests are captured.
- `da unwatch <tab>` – detach, drop the log.
- `da net <tab> [--all] [--grep <re>] [--json]` – one line per request:
  `n  METHOD  status  type  ms  size  url  ← initiator top frame`. Default shows API
  traffic only (XHR, Fetch, WebSocket, EventSource, Other with JSON content-type);
  `--all` everything. `--json` emits the summarized entries (for diffing).
- `da req <tab> <n> [--raw]` – full request: method, url, request headers, post data
  (`Network.getRequestPostData` when needed), response status/headers, response body
  (`Network.getResponseBody` on demand, base64 decoded when text, JSON pretty-printed,
  capped at EVAL_RESULT_CAP), timing, initiator stack (top 10 frames
  `fn url:line:col`), WebSocket frames for WS entries (last 50, each capped).
  Credential header values redacted unless `--raw`.
- `da har <tab> <out.har>` – HAR 1.2 export of the log (redacted unless `--raw`;
  bodies included when still retrievable).
- `da console <tab> [--clear]` – console API calls + uncaught exceptions + Log entries
  since watch: `level  text  (url:line)`, args previewed via RemoteObject previews.

Inspection (one-shot, attach on demand):
- `da inspect <tab>` – compact page summary: url, title, frame count, script count,
  localStorage/sessionStorage key names (no values), cookie names incl. httpOnly
  (`Network.getCookies`, no values), service workers, resource counts by type,
  page-declared WebMCP tools if `navigator.modelContext` exposes any (inventory only,
  never invoked).
- `da listeners <tab> <selector>` – for the first match (and `--ancestors` to include
  ancestors + window/document): `DOMDebugger.getEventListeners` → type, capture/passive/
  once, `url:line:col`, handler source preview (first 300 chars via
  `Runtime.callFunctionOn`).
- `da ax <tab> [selector]` – accessibility tree, compact indented `role "name"` lines
  (ignored nodes skipped, depth/size capped); with selector, that subtree only.
- `da sources <tab>` – scripts: id, url (or inline), length, sourceMapURL.
- `da source <tab> <id|url-substring> [--grep <re>] [--lines a:b]` – script text slice
  or grep hits with line numbers (capped). Uses `Debugger.enable` only for the call.
- `da coverage start|stop <tab>` – `Profiler.startPreciseCoverage({callCount:true,
  (Implemented with function-start breakpoints instead: chrome.debugger does not expose the Profiler domain.)
  detailed:false})` … `takePreciseCoverage`: functions executed in the window
  (name, url:line, count), grouped by script, capped. Answers "which code ran when I
  clicked X".
- `da shot <tab> <out.png>` – now via `Page.captureScreenshot` (works for background
  tabs); keep the captureVisibleTab path as fallback on failure.

Actions (trusted input via CDP, not synthetic DOM events):
- `da click <tab> <selector>` – scroll into view, center of the box, `Input.dispatchMouseEvent`
  pressed/released.
- `da type <tab> <selector> <text>` – focus then `Input.insertText`.
- `da key <tab> <key>` – `Input.dispatchKeyEvent` (Enter, Escape, Tab, arrows, single chars).
- `da nav <tab> <url>` – `Page.navigate` and wait for load (timeout).
- `da wait <tab> <selector> [ms]` – poll-free wait (MutationObserver in the page via
  `Runtime.evaluate awaitPromise`), default 5 s.

CLI only:
- `da net-diff <a.json> <b.json>` – compare two `da net --json` captures by
  method + URL (path, sorted query keys): added, removed, status/type changed.

## Memory / perf limits

Per tab log: ring buffer of 1000 entries; bodies are NOT copied into the extension
(retrieved on demand from Chrome's network buffer); WS frames ring of 200 per tab, each
payload truncated to 4 KB; console ring 500 entries. Everything bounded, everything freed
on detach. CDP command timeout 8 s. No polling loops.

## Redaction

Header names matched case-insensitively: authorization, proxy-authorization, cookie,
set-cookie, x-api-key, x-auth-token, x-csrf-token, and any header containing `token`,
`secret`, `session` or `auth` → value replaced by `<redacted N chars>`. `--raw` disables.
Storage and cookie VALUES are never shown by `inspect` (agent can still read them with
`da eval` when needed; that is deliberate and explicit).

## Steps (one subagent each, reviewed in between)

1. **Pure logic** in shared/ with node:test tests: net log (entry building from CDP
   Network events, ring buffer, API-type filter, summary line format with initiator
   top frame), redaction, HAR 1.2 builder, capture diff, AX tree compact formatter
   (from `Accessibility.getFullAXTree` node list), console entry formatter, coverage
   result formatter, op list in protocol.ts.
2. **CDP session manager + watch/unwatch/net/req/har/console** end to end: extension
   (lib/cdp.ts, debugger permission, lifecycle rules above), host op forwarding,
   CLI commands + help, host integration tests for forwarding. Update the host's
   forwarded-op allowlist from one list in protocol.ts.
3. **Inspection**: inspect, listeners, ax, sources, source, coverage, CDP screenshot.
4. **Actions**: click, type, key, nav, wait.
5. **Agent docs**: SKILL.md (when to watch, the investigate loop: watch → act (agent
   does it with click/type, or asks the user only when it truly can't) → net/req →
   listeners/coverage/source → write script → unwatch; always unwatch; API-response
   patching recipe with `@world main` fetch/XHR wrapper bound to `signal`), README,
   `da net-diff`.
6. **E2E**: extend scripts/e2e.ts: test page calls a JSON API (GET + POST with body and
   an Authorization header) on load and on button click, opens a WebSocket (local `ws`
   via node:http upgrade, minimal handshake) – or skip WS if it needs a dependency and say
   so; assert net/req (body, post data, redaction, initiator), har file valid JSON,
   console capture, listeners finds the button handler with its url:line, ax shows the
   button, sources/source grep finds a known string, coverage lists the click handler,
   click via CDP triggers the handler (isTrusted true), type/key/nav/wait work, shot of a
   background tab, unwatch → `chrome.debugger.getTargets()` shows the tab not attached,
   idle detach with a test-only short timeout env/storage override.
