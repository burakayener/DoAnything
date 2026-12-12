# DoAnything: implementation plan

The user tells their agent (Claude Code, Codex, ...) "on site X I want Y". The agent
reads the live page in the user's own Chrome (logged in, real profile) through the `da`
CLI, writes a userscript file, and the extension runs it right away in open tabs and on
every later visit. No approval step. Scripts are also manageable from the browser UI.

## Architecture

```
agent ──shell──> da (CLI) ──unix socket──> host (Node, spawned by Chrome)
                                              │  ▲ native messaging (stdio, 4-byte LE length + JSON)
scripts dir (~/.doanything/scripts) <──fs──┘  ▼
                                           extension (MV3, WXT)
                                             background: userScripts register/update/unregister,
                                                         execute into open tabs, answer tabs/eval/shot
                                             popup + manager page (React + Tailwind)
```

- **Single source of truth: the scripts directory.** Files `*.user.js` are enabled,
  `*.user.js.disabled` are disabled. The agent edits files directly (or via `da`); the
  browser UI sends edit/toggle/delete requests to the host, which writes the files.
  The watcher then pushes the new state to the extension. One path for every change.
- Data dir: `~/.doanything`, overridable with env `DOANYTHING_HOME` (tests MUST use it).
  Layout: `scripts/`, `da.sock`, `bin/` (host launcher). Dir mode 0700, socket 0600.
- Native host name: `com.doanything.host`. Extension ID is fixed by a `key` in the
  manifest (public key only; never commit a private key).

## Script format

```js
// ==UserScript==
// @name        YouTube title font
// @match       https://www.youtube.com/*
// @exclude-match https://www.youtube.com/embed/*   (optional, repeatable)
// @run-at      document-start | document-end | document-idle (default idle)
// @world       user | main          (default user = USER_SCRIPT world)
// @all-frames  (flag, optional)
// ==/UserScript==
```
Script id = file name without `.user.js` (`[a-z0-9-]+`, not starting with `_`).
The body runs inside a wrapper the extension adds:
```js
(() => { const g = (globalThis.__da ??= { ac: {}, errors: {} });
  g.ac[ID]?.abort(); const signal = (g.ac[ID] = new AbortController()).signal;
  try { BODY } catch (e) { g.errors[ID] = String(e?.stack ?? e); console.error('[da]', ID, e); } })();
```
Re-running an updated script aborts the old copy, so observers/listeners bound to
`signal` never pile up. Removing a script executes `globalThis.__da?.ac[ID]?.abort()`
in open tabs.

## Protocol (shared/protocol.ts)

Request `{ id, op, ...args }`, response `{ id, ok: true, result } | { id, ok: false, error }`.
- da → host → extension: `tabs`, `eval {tab, code}`, `shot {tab}` (returns PNG data URL; da writes file).
- extension → host: `list`, `write {id, code}`, `setEnabled {id, enabled}`, `remove {id}`.
- host → extension (push, no id): `scripts {scripts: [{id, code, enabled}]}` on connect and on change.
- da → host only (no extension needed): `ls`, `cat`, `write`, `enable`, `disable`, `rm` act on files.
Host keeps a pending map with a 10 s timeout per request. `eval` results are capped at 100 KB
(truncated with a marker). Native messages host→Chrome are capped at 1 MB by Chrome; a
scripts push larger than ~900 KB is split into several `scripts` messages with a `partial` flag
(or one message per script); keep it simple and correct.

`eval` runs via `chrome.userScripts.execute` in the default USER_SCRIPT world, so it can read
`globalThis.__da.errors`. The code's completion value is the result (promises are awaited by
Chrome). `tab` accepts a numeric tab id or a URL substring (first match).

## Shared rules (every agent)

- Repo: `/Users/kit/Documents/GitHub/DoAnything`. pnpm workspace. TypeScript strict everywhere.
- Node 26 runs `.ts` directly (type stripping): host and CLI need no build. Use only
  erasable TS syntax in `host/` and `shared/` (no enums, no namespaces, no parameter
  properties), `import type` for types, `.ts` extensions in relative imports.
- Extension: WXT + React + Tailwind (v4). Look up current WXT / Tailwind docs with
  Context7 before writing config; do not guess APIs.
- Tests: `node --test` for host/shared (`pnpm test` at root). `pnpm typecheck` must pass.
  `pnpm build` must pass once the extension exists.
- Never touch the real `~/.doanything`, `~/.claude`, `~/.codex` or the real Chrome profile
  in tests; use `DOANYTHING_HOME` and temp dirs. Keep temp dir paths short (macOS socket
  path limit is 104 bytes).
- No new dependency for something a few lines can do. No speculative options.
- Memory/perf: every listener, observer, timer, pending promise and child process has a
  cleanup path. Reconnects use backoff (cap 30 s), never a tight loop. Debounce fs events.
- Security: no `externally_connectable`, no `web_accessible_resources`, no content script
  that listens to page messages. Never load remote code. Socket/dir permissions as above.
- Commits: atomic, one concern each, Conventional Commits (`feat(host): ...`), no amend,
  no push (the reviewer pushes). Run typecheck + tests before each commit.
- Report back: commit hashes, what you verified and how, anything skipped or unsure.

## Steps

### 1. Scaffold
pnpm workspace with `shared/`, `host/`, `extension/`. Root `package.json` scripts:
`typecheck`, `test`, `build`. Root tsconfig base. `.gitignore` (node_modules, .output,
.wxt, dist, *.pem). WXT extension skeleton with React + Tailwind, a background entry
that does nothing yet, an empty popup and an empty manager page (`entrypoints/manager/`,
an unlisted page). Manifest: permissions `userScripts`, `nativeMessaging`, `tabs`,
`storage`; host_permissions `<all_urls>`; fixed `key` (generate an RSA key with
openssl, keep only the public key in the repo, store the derived extension ID in
`shared/constants.ts` with a test that recomputes the ID from the key).
Done: `pnpm install && pnpm typecheck && pnpm test && pnpm build` pass.

### 2. Shared pure logic + tests
`shared/`: `parseHeader(code) -> {name, matches, excludeMatches, runAt, world, allFrames}`
with validation errors (no @match → error), `wrapScript(id, code)`, `isValidId`,
native-messaging frame `encode`/`decode` (streaming decoder that handles split and
merged chunks), protocol types. Tests for each, including edge cases (CRLF, missing
header, multiple @match, chunk boundaries inside the length prefix).

### 3. Host + CLI
`host/host.ts`: stdio NM ↔ extension, unix socket server for `da`, scripts dir watcher
(debounced, pushes full state on change and on connect), file ops, pending-request map
with timeout, clean exit when stdin closes (remove socket, close watcher). Atomic file
writes (write temp + rename). `host/da.ts` CLI: `tabs`, `eval <tab> <code|->` (stdin with
`-`), `shot <tab> <out.png>`, `ls`, `cat <id>`, `write <id> <file|->`, `enable/disable/rm <id>`.
Clear error when the host is not running ("Chrome closed or extension not connected").
Integration test: spawn host with a temp `DOANYTHING_HOME`, act as fake Chrome on its
stdio, run CLI commands against it, assert round trips, push on file change, timeout.

### 4. Extension background
connectNative with backoff reconnect; on `scripts` push, diff by content hash and call
`userScripts.register/update/unregister` (persisted registrations, so scripts run even
before the host connects after a browser restart); after a change, execute the wrapped
script into open tabs matching its patterns (`tabs.query({url})`) and run the abort
snippet for removed/disabled ones. Handle `tabs`, `eval`, `shot` requests. Detect the
"Allow User Scripts" toggle being off (`chrome.userScripts` undefined / throws) and
report it in a status stored in `chrome.storage.session` for the UI. Keep the logic
that does not need `chrome.*` in pure functions with tests.

### 5. UI
Popup: connection status (host connected? user scripts allowed? with the exact fix
instructions), scripts matching the active tab with enable toggles, "Open manager".
Manager page: list all scripts, enable/disable, edit code (plain textarea with monospace,
save), create, delete, show parse errors. All changes go through the host (`write`,
`setEnabled`, `remove`) and the UI re-renders from the pushed state. Small, clean, Tailwind.

### 6. Install + agent instructions
`host/install.ts` (`pnpm run install-host`): creates `~/.doanything/{scripts,bin}`, a
launcher `bin/host` (`#!/bin/sh` exec absolute node path + absolute host.ts, because
Chrome starts hosts with a minimal PATH), native host manifests for Chrome, Chrome for
Testing and Chromium user dirs that exist (plus `--user-data-dir <dir>` option), symlink
`da` into `~/.local/bin`, install the agent skill to `~/.claude/skills/doanything/SKILL.md`,
and an idempotent marked block in `~/.codex/AGENTS.md`. `--uninstall` reverses it.
`--home`/env overrides so it is testable in a temp dir; test it that way.
`agent/SKILL.md`: when to use (user wants to change a site's look or behavior), the loop
(`da tabs` → `da eval` probes → write script → verify with `da eval`, check
`__da.errors`), script rules (prefer CSS; at document-start append style to
`document.documentElement`; bind observers/listeners to `signal`; narrow observers and
disconnect when done; no polling intervals; no remote code; one file per site+feature;
use `@world main` only when page JS must be patched). README with setup (3 user steps).

### 7. End-to-end in a real browser
Script `pnpm e2e` (scripts/e2e.ts) using Chrome for Testing with `--load-extension`
and a temp `--user-data-dir`: install host into that user-data-dir, enable the
"Allow User Scripts" toggle (via CDP on chrome://extensions or a supported flag; find
out), serve a local test page with a fake modal, then: `da tabs`, `da eval`, write a
script hiding the modal → applied to the open tab without reload, reload → still
applied at document-start, update the script 3× → exactly one observer active, delete →
cleaned up. Fix bugs found in earlier steps as separate commits.
