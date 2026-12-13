# DoAnything phase 3: Zen and Firefox (Gecko)

Goal: the same `da` commands and userscripts work in the user's everyday Gecko browser, **Zen first**
(the maintainer's browser), Firefox release second, while the Chrome path (`chrome.debugger`/CDP) stays as it is.
**Setup must be easy**: one terminal command plus at most three clicks, and one command that tells
what is broken and how to fix it.
"Gecko" means Zen or Firefox. Phase 1 (docs/PLAN.md) and phase 2 (docs/PLAN-2.md) **Shared rules** still apply.

## Mechanism

Gecko has no `chrome.debugger` and no CDP (removed in Firefox 141). Its replacement is **WebDriver BiDi**, which an
extension cannot reach. So on Gecko the devtools ops run **in the native host**, not in the extension:

```
da ──unix socket──▶ host (Node) ──native messaging──▶ Gecko extension   (tabs, eval, open, close, scripts, GM_*)
                      │
                      └──WebSocket ws://127.0.0.1:<port>/session──▶ remote agent (WebDriver BiDi)
                                                                     (watch, net, req, har, console, inspect,
                                                                      sources, source, shot, click, type, key, nav, wait)
```

- BiDi code lives in a new workspace package **`@doanything/firefox`** (folder `firefox/`), loaded only by a Gecko host.
  It imports `shared/`, never `extension/`.
- The extension stays **one WXT project** built twice (`chrome-mv3`, `firefox-mv3`); browser-only code is behind
  `import.meta.env.FIREFOX`. A second extension package would duplicate ~500 lines (userscripts, GM_*, UI).
- BiDi needs the browser started with `--remote-debugging-port`. `da start` does that, and install adds a
  "Zen (DoAnything)" launcher app so daily use is a normal click. Userscripts work without it.

## Setup the user sees (the target this plan is built around)

Zen (or Firefox) user, from the repo:

```
./install.sh                     # detects Chrome, Zen, Firefox; asks one question for Zen
```

1. install.sh builds, registers the host for every detected browser, writes the profile prefs (Zen: asks
   "Allow unsigned add-ons in Zen? DoAnything is not signed by Mozilla [Y/n]").
2. If Zen is running it asks the user to quit it (Cmd+Q; Zen's own session restore brings the tabs back) and waits;
   then starts Zen with remote control on (`da start`) and installs the extension **permanently over BiDi**
   (`webExtension.install`, `moz:permanent: true`; spike 0.8) — no click. Fallback when BiDi install fails:
   `open -a Zen <xpi>` → **click "Add"**.
3. The extension opens its setup page on install → **click "Grant permissions"** (the only click).
4. Done. `da doctor` prints `all good`. Daily: open Zen from "Zen (DoAnything)" in Applications/Dock (or `da start`).

Chrome stays: Load unpacked + "Allow User Scripts" toggle, but install now opens the extension's setup page,
whose button deep-links to the toggle (the `Problems` component already has it).
Firefox release: same as Zen, except install downloads the **signed** XPI from the GitHub release (no question).

`da doctor` (any time, and the agent runs it on any connection error) checks every link and prints one fix per problem.

## Gecko browsers supported

| | Zen | Firefox release |
|---|---|---|
| Binary (macOS) | `/Applications/Zen.app/Contents/MacOS/zen` | `/Applications/Firefox.app/Contents/MacOS/firefox` |
| Binary (Linux) | `zen` on PATH | `firefox` on PATH |
| Profile root (macOS / Linux) | `~/Library/Application Support/zen` / `~/.zen` | `~/Library/Application Support/Firefox` / `~/.mozilla/firefox` |
| Native manifest dir | the **Mozilla** dir (Zen does not read a `zen/` dir: zen-browser/desktop#13214, #10622) | Mozilla dir |
| Gecko | follows Firefox release (installed 1.25b = Gecko 161) | — |
| Unsigned add-on, permanent | **yes**: built with `MOZ_REQUIRE_SIGNING` off (checked in the installed `AppConstants.sys.mjs`), so `xpinstall.signatures.required=false` (default `true`) is honored | no: AMO-signed XPI |
| Remote agent (BiDi) | compiled in (`chrome/remote/…` in `omni.ja`) | yes |

Zen specifics: never open windows over BiDi (`browsingContext.create` → `openWindow() not supported in Zen`, #16446;
`da open` already uses `tabs.create`). Some Zen builds fail the first `connectNative` spawns (#15123); the extension's
reconnect with backoff covers it, and e2e/doctor allow a slow first connect.

## How others did it (Dec 2026)

| Project | Browser link | Devtools-level features on Gecko |
|---|---|---|
| Tampermonkey (Firefox) | own content-script injection | none |
| Tampermonkey/tampermonkey-mcp (official) | MCP server opens a localhost WebSocket; user pastes port + token into the "Tampermonkey Editors" extension | none: script CRUD only |
| kstrikis/MCPMonkey (Violentmonkey fork) | extension → localhost WebSocket; temporary add-on only | tabs, page styles |
| railsblueprint/blueprint-mcp | extension → localhost WebSocket; AMO-listed | network, console, clicks (extension-only → synthetic events) |
| mozilla/firefox-devtools-mcp | **WebDriver BiDi** with launch flags; Firefox ≥ 153; one client | network, console, click/fill, screenshot, eval; no listeners, no script sources |

Our userscript side already beats the Tampermonkey MCP setup (unix socket mode 0600; no port, no token to paste).
For devtools-level work Mozilla's own tool uses the same path as this plan, with the same gaps.

## Facts this plan relies on (checked Dec 2026; sources at the end)

| Fact | Firefox |
|---|---|
| `userScripts` MV3 API (register/update/unregister/getScripts/configureWorld/worldId, `onUserScriptMessage`) | 136 |
| `userScripts.execute` | 153 |
| `userScripts` is **optional-only** (`optional_permissions` + `permissions.request`); user scripts are cleared on extension update | 136 |
| `scripting.executeScript({world:'MAIN'})` | 128 |
| `runtime.getContexts` | 127 |
| MV3 background = event page (`background.scripts`); an open native port keeps it alive | 106 |
| Native manifest `allowed_extensions: [gecko id]`; macOS `~/Library/Application Support/Mozilla/NativeMessagingHosts/`, Linux `~/.mozilla/native-messaging-hosts/`; host argv `[manifestPath, extensionId]` | — |
| No `debugger`, no `offscreen` | — |
| `downloads.download` with a blob URL made in the event page works; revoke only after completion | — |
| `data_collection_permissions` required for new add-ons | 140 |
| Firefox Release/Beta refuse unsigned add-ons | — |
| BiDi: one session at a time; no auth; loopback only; requests **without** an `Origin` header accepted | — |
| BiDi `network.*` events carry `destination`, `initiatorType`, headers, timings; initiator always `{type:"other"}` | — |
| BiDi `network.addDataCollector`/`getData`: `response` 143, `request` 146; total cap 200 MB | 146 |
| BiDi has **no** WebSocket frames, accessibility tree, event listeners, script list/source/coverage | — |
| BiDi top-level context id: UUID stable across navigations; no public mapping to `tabs.Tab.id` | — |
| Remote agent start applies "recommended prefs" for the run (no update checks, no crash restore…) unless `remote.prefs.recommended=false` | — |
| Port busy for 5 s at startup → browser quits | 136 |

`strict_min_version` = **153.0** (`userScripts.execute`).

## Parity

| Op | Chrome (CDP) | Gecko (BiDi) |
|---|---|---|
| tabs, open, close, eval | extension | extension (same code) |
| watch / unwatch | Network+Runtime+Log | `session.subscribe` network.* + `log.entryAdded` for the context; `addDataCollector({dataTypes:['response','request']})` |
| net | ✓ | ✓ without the `← initiator` column |
| req | ✓ post data, body, initiator, WS frames | ✓ post data + body (`getData`); no initiator; WebSocket entries not captured |
| har, console, inspect, shot | ✓ | ✓ |
| click / type / key / nav / wait | ✓ | ✓ (`input.performActions`, `browsingContext.navigate`, `script.evaluate`) |
| sources | all scripts | **partial**: `<script>` elements + resource-timing scripts; first line says so |
| source | Debugger | **partial**: inline → element text; external → `getData` body if watched, else in-page `fetch(url,{cache:'force-cache'})`; cross-origin without CORS → error `run "da watch <tab> --reload" first` |
| listeners | ✓ | ✗ `listeners is not available in Firefox/Zen (no API exposes event listeners); try: da source <tab> <url> --grep addEventListener` |
| ax | ✓ | ✗ `ax is not available in Firefox/Zen (WebDriver BiDi has no accessibility tree)` |
| coverage | ✓ | ✗ `coverage is not available in Firefox/Zen (no debugger API)` |

## Monorepo layout

```
pnpm-workspace.yaml     + firefox
package.json            test glob + "firefox/**/*.test.ts"; build builds both browsers; e2e:firefox; firefox:sign
firefox/                @doanything/firefox (new)
  package.json          private, type module, scripts.typecheck; devDependencies: web-ext (signing only)
  tsconfig.json         extends ../tsconfig.base.json
  apps.ts               Gecko app table (zen, firefox, firefox-developer-edition, nightly): binary, profile root, detection
  profile.ts            default profile from profiles.ini; user.js block add/remove
  config.ts             ~/.doanything/gecko.json { [app]: { bin, profileRoot, port } } read/write
  launch.ts             da start [--restart]; launcher app (macOS) / .desktop (Linux)
  bidi.ts               BiDi client over an injected transport (global WebSocket in prod)
  session.ts            one BiDi session per host; tab → context; per-tab state; idle timers
  netlog.ts             BiDi network events → shared NetEntry
  console.ts            log.entryAdded → shared ConsoleEntry
  keys.ts               keySpec names → WebDriver key values
  actions.ts            click, type, key, nav, wait
  inspect.ts            inspect, shot, sources, source; listeners/ax/coverage errors
  driver.ts             handleGecko(req, located) for DEVTOOLS_OPS
  *.test.ts             node:test, no browser
scripts/e2e-firefox.ts  real Zen/Firefox end to end (temp profile)
```

## Steps (serial; each ends committed and green)

Each step: `pnpm typecheck && pnpm test` green, Chrome unchanged (`pnpm build` still yields a working `chrome-mv3`;
`pnpm e2e` stays green where it was green before), one commit. Never touch the user's real browser profiles,
the user's running browsers, or the installed host (`~/.doanything`, real NativeMessagingHosts) from tests or spikes:
temp dirs, temp profiles, `--home`, `DOANYTHING_HOME` only.

### 0. Spike on real Zen (temp profile; automated; ~2 h)

Run the installed Zen with a **temp profile** (`zen -no-remote -profile <tmp> --remote-debugging-port <free port>`),
never the user's; the temp profile's user.js gets the first-run prefs listed in step 14 first. Each unknown has its fallback decided now. Write results into a "Spike results" section here and
commit the doc; later steps take the branch the results pick.

| # | Check | If yes | If no |
|---|---|---|---|
| 0.1 | `session.new` shows **no** connection prompt | nothing | `da start` prints "click Allow in Zen once per start"; host error says the same |
| 0.2 | `remote.prefs.recommended=false` and `dom.webdriver.enabled=false` in `user.js` are honored (`navigator.webdriver === false`) | nothing | README lists the side effects; keep the block |
| 0.3 | `unhandledPromptBehavior: {default:'ignore'}` leaves page `alert()`s open | nothing | host holds a session only while an op runs or a tab is watched |
| 0.4 | `input.performActions` and `captureScreenshot` work on a background tab | nothing | `click/type/key/shot` on a non-selected tab → `Zen acts only on the visible tab: ask the user to switch to tab N` |
| 0.5 | `execCommand('insertText')` after `focus()` fills input, textarea, contenteditable | `type` uses it | `type` sends `keyDown/keyUp` per grapheme |
| 0.6 | MV3 `host_permissions` granted at install | Grant asks for `userScripts` only | Grant requests `userScripts` + `<all_urls>` in one call |
| 0.7 | BiDi can click in `moz-extension://…/manager.html` | e2e clicks Grant | e2e covers BiDi ops; userscripts on Gecko go on the manual checklist in README |
| 0.8 | unsigned XPI installs **permanently** (about:addons → Install from file) with `xpinstall.signatures.required=false`, survives restart | Zen path = unsigned XPI | Zen path = temporary install by `da start` (`webExtension.install`) each start; doctor/README say so |
| 0.9 | `userScripts` works with no extra pref | nothing | user.js block adds `extensions.userScripts.mv3.enabled=true` |
| 0.10 | Zen with `HOME=<tmp>` reads native manifests from `<tmp>/Library/Application Support/Mozilla/…` | e2e fully isolated via HOME | e2e backs up the real `com.doanything.host.json` (if any), writes its own, restores it in `finally` |
| 0.11 | `browser.sessionstore.resume_session_once=true` in user.js restores tabs on the next start, then Zen resets it | `--restart` uses it | `--restart` asks the user to quit Zen themselves (Cmd+Q) and waits |

## Spike results

Run on the installed Zen 1.25b (Gecko 161), `-no-remote`, temp profiles with the first-run prefs, 2026-12-13.
Scripts and the throwaway extension are outside the repo (session scratchpad).

| # | Result | Evidence | Branch later steps take |
|---|---|---|---|
| 0.1 | **yes** | `session.new` answered at once, `browserName: zen`, no prompt; no welcome wizard with the first-run prefs | nothing |
| 0.2 | **no** | `navigator.webdriver === true` with `dom.webdriver.enabled=false` (and `remote.prefs.recommended=false`) in user.js. `remote.prefs.recommended`: not verifiable from content; the only visible effect (session restore) did not differ with it on or off | README lists the side effects. Drop `dom.webdriver.enabled` from the user.js block (no effect); keep `remote.prefs.recommended=false` (harmless) |
| 0.3 | **yes** | with `unhandledPromptBehavior:{default:'ignore'}` a delayed `alert()` fired `userPromptOpened` (handler `ignore`), stayed open 4.5 s+, `script.evaluate` still worked meanwhile, `handleUserPrompt` closed it | nothing |
| 0.4 | **yes** | `browsingContext.create({type:'tab'})` works in Zen (tab opens; `window.open` too); on a `visibilityState: hidden` tab `performActions` clicked with `event.isTrusted === true` and `captureScreenshot` returned a valid PNG. `browsingContext.activate` also works | nothing |
| 0.5 | **partial** | `execCommand('insertText')` after `focus()` fills `input` and `textarea` (value right, `input` event fired, also on a background tab). **contenteditable returns `false` and inserts nothing after `focus()` alone**; it works after placing a collapsed Selection range at the end of the element | `type` uses `insertText`; for contenteditable first `getSelection().removeAllRanges(); addRange(range collapsed at end)` (or only when `el.isContentEditable`) |
| 0.6 | **yes** | extension installed with `host_permissions:['<all_urls>']`: `permissions.getAll()` in the background already shows `origins:['<all_urls>']`, no prompt | Grant asks for `userScripts` only |
| 0.7 | **partial** | Without `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`: `browsingContext.navigate` to `moz-extension://` is refused, and `script.evaluate`, `captureScreenshot`, `activate`, `performActions` on an extension page fail with "System access is required". With that env var on Zen: the extension page (opened by the extension via `tabs.create`) can be evaluated, screenshotted, and a `performActions` click lands (`isTrusted: true`). **Not verified:** whether the click's `permissions.request({permissions:['userScripts']})` resolves: the permission prompt is browser chrome UI, nothing granted within 6 s; the same call from the background fails with "may only be called from a user input handler", so the page click is the right gesture | e2e starts Zen with `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` and opens the page via the extension (`tabs.create`); it clicks Grant but does not wait for a grant. Userscripts on Gecko go on the manual checklist in README (the doorhanger cannot be accepted over BiDi) |
| 0.8 | **partial** | `webExtension.install` (`archivePath` unsigned `.xpi`, `moz:permanent: true`) with `xpinstall.signatures.required=false` succeeds; after SIGTERM + restart on the same profile the extension is installed and its background runs again. `extensions.webextensions.uuids` pref fixed the `moz-extension://` UUID. **Not tested:** the about:addons "Install from file" click path | Zen path = unsigned XPI (`da start` may also use `webExtension.install` for e2e) |
| 0.9 | **partial** | `chrome.userScripts` is `undefined` before the grant (as designed: optional-only). Whether it works after a grant with no extra pref could not be checked: the grant needs the doorhanger click (0.7) | keep user.js block without `extensions.userScripts.mv3.enabled` (default on since 136); `da doctor` reports `userScriptsAvailable` after the grant, so a false there is caught |
| 0.7/0.9 follow-up | **resolved** | With `extensions.webextOptionalPermissionPrompts=false` (e2e profile only) and `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`, a BiDi click on "Grant permissions" resolves `permissions.request` with no doorhanger; `da doctor` then shows userScripts granted, and `da eval` (isolated + MAIN) and put/ls/rm of a userscript work with no extra pref. `browsingContext.activate` is refused on the extension page, so the grant is clicked before any other tab is opened | e2e-firefox covers it |
| 0.10 | **no** | With `HOME=<tmp>` and a valid manifest in `<tmp>/Library/Application Support/Mozilla/NativeMessagingHosts/com.spike.host.json`, `connectNative` fails with `No such native application com.spike.host`; no marker written. Zen on macOS apparently resolves the user dir without `$HOME`. Not checked: the real dir (never touched) | e2e backs up the real `com.doanything.host.json` (if any), writes its own, restores it in `finally` |
| 0.11 | **no** | tabs not restored with `browser.sessionstore.resume_session_once=true` in user.js (restart showed only `about:blank`). In a temp profile Zen never wrote any `sessionstore-backups` file, even after 20 s and with `remote.prefs.recommended=false`; so a temp profile cannot show a restore. Graceful Cmd+Q not tested (not allowed on a shared desktop). `prefs.js` does not contain the pref after quit | `--restart` asks the user to quit Zen themselves (Cmd+Q) and waits |

Findings that contradict or extend the plan:
- **0.2 contradicts** "`dom.webdriver.enabled=false` makes `navigator.webdriver` false": it stays `true`.
- **`browser.close` does not quit Zen** (returns `{}` but the process kept running 30 s+). Tests/e2e stop it with SIGTERM by pid (exits cleanly in under a second); `da start --restart` must not rely on `browser.close`.
- **0.7**: extension pages need `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`; the launcher (`da start`) would have to set it for e2e only, not daily use.
- `browsingContext.create` works in Zen, so the "never open windows over BiDi" rule (windows only, `openWindow()`) is not contradicted for tabs; windows not tested.

AMO signing (Firefox release only) is not spiked: it needs the maintainer's AMO key; step 13 makes it a maintainer task.

### 1. Shared preparation (no behavior change)

- `shared/protocol.ts`: `DEVTOOLS_OPS` (the 18 ops of `CDP_OPS ∪ INSPECT_OPS ∪ ACTION_OPS`); the lists in
  `extension/lib/*` derive from it. Internal request `{ id; op: 'locate'; tab }` → `{ tabId, url, active, windowId, nonce }`
  (not in `EXTENSION_OPS`: `da` cannot send it). New op `status` in `EXTENSION_OPS` → `{ browser: 'chrome'|'firefox',
  version, userScriptsAvailable }` (for doctor).
- `shared/page.ts`: move `PAGE_INFO`, `frameUrls`, `keyList`, `grepSource`, `sourceLine` (from `extension/lib/inspect.ts`),
  `HIT` and a `waitExpression(selector, ms)` builder (from `extension/lib/actions.ts`). Tests in `shared/page.test.ts`.

### 2. Browser identity, sockets, `da --browser`

- Host browser = `chrome` unless `DOANYTHING_BROWSER=gecko` (set by the Gecko launcher); a Gecko host names itself from
  its parent process (`ps -o comm= -p <ppid>` basename: `zen`, `firefox`, else `firefox`).
- `host/store.ts`: `sockPath(name)` → `da.sock` for chrome (unchanged), `da-zen.sock`, `da-firefox.sock`.
  Each host listens on its own socket; two browsers never delete each other's socket.
- `host/da.ts`: global `--browser chrome|zen|firefox` (or `DA_BROWSER`). Without it: use the one socket that answers;
  several → `several browsers are connected (chrome, zen): pass --browser <name>`; none →
  `DoAnything is not connected to a browser: run "da doctor"`. Script commands (`ls`, `cat`, `write`, …) need none.
- Extension `status` op implemented in background.ts.
- Tests: host socket naming per env/parent; da selection with fake socket servers.

### 3. Extension: Gecko build + setup page

- `wxt.config.ts`: `manifest: ({ browser }) => …`. chrome: as today. firefox: no `key`;
  `permissions: ['nativeMessaging','tabs','storage','notifications','downloads','alarms','scripting']`;
  `optional_permissions: ['userScripts']`; `host_permissions: ['<all_urls>']`;
  `browser_specific_settings.gecko = { id: FIREFOX_EXTENSION_ID, strict_min_version: '153.0', data_collection_permissions: { required: ['none'] } }`.
- `shared/constants.ts`: `FIREFOX_EXTENSION_ID = 'doanything@doanything.local'`.
- `extension/package.json`: `build` = `wxt build && wxt build -b firefox --mv3`; `zip:firefox` = `wxt zip -b firefox --mv3`.
- `background.ts`:
  - `initCdp()` and the CDP/INSPECT/ACTION branches only when `!import.meta.env.FIREFOX` (tree-shaken from Gecko).
  - `locate` (Gecko): resolve the tab as today; `chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, world: 'MAIN',
    func: (n) => { globalThis[Symbol.for('doanything.locate')] = n }, args: [nonce] })`, `nonce = crypto.randomUUID()`.
    Failure → `cannot inspect this page (about: pages and the add-on store are not scriptable)`.
  - GM_download (Gecko): fetch in the event page itself (it has a DOM), same rules as the offscreen document; the fetch +
    `dispositionName` move from `entrypoints/offscreen/main.ts` to `extension/lib/gmfetch.ts`, used by both.
    The `downloads.onChanged` revoke works unchanged (`blob:moz-extension://…` starts with `'blob:' + runtime.getURL('')`).
  - `chrome.permissions.onAdded` → same path as the `reconnect` message.
  - `runtime.onInstalled` with reason `install` (both browsers) → open `manager.html` (its `Problems` block is the setup page).
- `entrypoints/offscreen/index.html`: `<meta name="manifest.include" content="['chrome']" />`.
- `components/ui.tsx` `Problems`: on Gecko, "User scripts are turned off" gets **Grant permissions**
  (`chrome.permissions.request({ permissions: ['userScripts'] /* + origins per 0.6 */ })`) instead of the chrome:// text;
  "Host not connected" says `run ./install.sh, then "da doctor"` (both browsers).

### 4. `firefox/` package skeleton: apps, profile, config

- Workspace entry, `package.json`, `tsconfig.json`, root test glob, typecheck.
- `apps.ts`: per app (zen, firefox, firefox-developer-edition, nightly): macOS app path + binary, Linux binary name,
  profile root; `installed()` lists those present.
- `profile.ts`: `defaultProfile(root)` from `profiles.ini` (`[Install*] Default=` first, else `[Profile*] Default=1`,
  relative/absolute paths); `writeUserJs(profile, prefs)` / `removeUserJs(profile)` between `// doanything:start` and
  `// doanything:end`, idempotent, keeps the rest of the file byte for byte.
  Prefs: `remote.prefs.recommended=false`; Zen + consent: `xpinstall.signatures.required=false`.
  (Spike: `dom.webdriver.enabled=false` has no effect, so it is not written; `extensions.userScripts.mv3.enabled` not needed.)
- `config.ts`: `~/.doanything/gecko.json` read/write (mode 0600), default port 9333 (zen) / 9334 (firefox).
- Tests: profiles.ini fixtures, user.js round trips, config defaults.

### 5. Install

- `host/install.ts`:
  - Mozilla native manifest dir (macOS `~/Library/Application Support/Mozilla/NativeMessagingHosts`, Linux
    `~/.mozilla/native-messaging-hosts`), created when any Gecko app is installed (`apps.installed()`).
  - Launcher `~/.doanything/bin/host-gecko` = `bin/host` + `export DOANYTHING_BROWSER=gecko`;
    manifest `{ name, description, path: host-gecko, type: 'stdio', allowed_extensions: [FIREFOX_EXTENSION_ID] }`.
  - Per detected Gecko app: user.js block (signatures pref only with `--allow-unsigned`); `--uninstall` removes
    launchers, manifests, user.js blocks, launcher apps.
  - Tests in `host/install.test.ts` (fake HOME with fake app dirs).
- `install.sh`: builds both; zips Gecko to `firefox/dist/doanything-<version>-unsigned.xpi`; detects browsers and
  prints/does only the steps for those found:
  - Zen (TTY): asks the unsigned question → `--allow-unsigned`; then `da start zen --restart --install <xpi>`
    (asks to quit Zen if it runs, starts it with remote control, `webExtension.install` permanent; on failure
    `open -a Zen <xpi>` / Linux `zen <xpi>`). Non-TTY: flags `--allow-unsigned`, `--restart`, else prints the commands.
  - Firefox release: downloads `https://github.com/kemalilketuna/DoAnything/releases/download/v<version>/doanything-<version>.xpi`
    (owner/repo from `git remote get-url origin`); missing → prints "no signed build for <version>; maintainers: pnpm firefox:sign".
  - Chrome: as today, plus the setup page opens itself after Load unpacked.
  - Ends with `da doctor`.

### 6. `da start`

- `da start [zen|firefox] [--restart] [--install <xpi>] [--port n] [--bin path]` → `firefox/launch.ts`.
  App: argument, else saved, else the only installed one; several and none saved → error listing them.
- Port: saved, else default; busy → next free up to +10 (the browser quits on a busy port); saved after a successful start.
- Not running → spawn detached `<bin> --remote-debugging-port <port>`; wait ≤ 10 s for `ws://127.0.0.1:<port>/session`.
- Running without remote control: without `--restart` → error `Zen is running without remote control: run "da start --restart" (tabs come back)`.
  With `--restart` (spike 0.11 "no"): prints `Quit Zen (Cmd+Q); your tabs come back through Zen's session restore.
  Waiting…` and waits (no timeout while a TTY; 2 min otherwise) for the process to exit, then starts it.
  Never quits the browser itself (BiDi `browser.close` does not quit Zen either, per spike).
- Running with remote control already → print `already running with remote control on port N`.
- Launcher app: macOS `~/Applications/Zen (DoAnything).app` via `osacompile` (runs `da start zen`, so it works whether Zen
  is open or not); Linux `~/.local/share/applications/doanything-zen.desktop`. Made by install, removed by uninstall.
- `--install <xpi>`: after start, `webExtension.install({ extensionData: { type: 'archivePath', path }, 'moz:permanent': true })`
  in a short BiDi session (`session.end` after). Requires `xpinstall.signatures.required=false` for an unsigned XPI.
- Tests stop browsers they start with SIGTERM by pid (spike: `browser.close` leaves Zen running).
- Tests: port selection with an occupied port, app choice, osascript/command lines built (spawn injected).

### 7. `firefox/bidi.ts`

- `createBidi(transport)`; `connectBidi(url)` wraps the global `WebSocket` (Node ≥ 22.18; sends no `Origin`, as the agent requires).
- `send(method, params, ms = 8000)`; errors `"<error>: <message>"`; timeout `BiDi <method> timed out`; `on(fn)` events; close rejects pending.
- `session.new({ capabilities: { alwaysMatch: { unhandledPromptBehavior: { default: 'ignore' } } } })`.
  "Maximum number of active sessions" → `another automation client (Playwright, Selenium…) controls this browser; close it first`.
  Refused → `Zen is not running with remote control: run "da start"` (app name from the host).
- Tests with a fake transport.

### 8. `firefox/session.ts` + net/console logs

- One connection + session per host, opened on the first devtools op; port from `gecko.json` for this host's app.
- `locate`: extension `locate` → `script.evaluate("globalThis[Symbol.for('doanything.locate')]")` in each top-level context
  of `getTree({ maxDepth: 0 })`; exactly one match (else `could not match tab N to a browsing context; reload the tab and retry`);
  delete the symbol there. Cache `tabId → context`; drop on `contextDestroyed`; re-locate once on "no such frame".
- Per-tab state like `CdpSession` (watching, net, con, idle 2 min / 15 min, test override `DOANYTHING_BIDI_IDLE_MS`,
  subscription id, collector id). Detach = `session.unsubscribe({ subscriptions })` + `removeDataCollector` + clear.
  `session.end` after 15 min with no tab state, and on host shutdown.
- `netlog.ts` → shared `NetLog`: key `request.request`; higher `redirectCount` ends the previous entry (`redirectTo`);
  type from `initiatorType`/`destination` (xmlhttprequest→XHR, fetch→Fetch, beacon→Ping, document|iframe→Document,
  script→Script, style→Stylesheet, image→Image, font→Font, audio|video|track→Media, manifest→Manifest, else Other);
  headers `[{name, value:{value}}]` → record (repeats joined `, `); `start`/`wallTime` = timestamp/1000, `end` on
  responseCompleted/fetchError; `timing = { requestTime: start, sendStart: requestStart−requestTime, sendEnd: same,
  receiveHeadersEnd: responseStart−requestTime }`; `size = bodySize ?? bytesReceived`; `hasPostData = request.bodySize > 0`;
  bodies via `getData` with Chrome's decode/omit rules; missing → `(body no longer available)`.
- `console.ts`: `log.entryAdded` → `ConsoleEntry`; JS errors prefixed `Uncaught `.
- Tests: recorded event fixtures (redirect chain, failed fetch, POST, binary body, console + error) → `netLines`,
  `formatDetail`, `buildHar`.

### 9. `firefox/actions.ts` + `keys.ts`

- Element via `locateNodes({ locator: { type: 'css', value }, maxNodeCount: 1 })`; none → `no element matches <selector>`.
- click: `scrollIntoView({block:'center',inline:'center'})`, rect center, shared `HIT` check (same errors as Chrome),
  `performActions` pointer move (viewport) / down / up, then `releaseActions`.
- type: `focus()` + 0.5 branch; returns the value. key: WebDriver values — Enter U+E007, Escape U+E00C, Tab U+E004,
  Backspace U+E003, Delete U+E017, Home U+E011, End U+E010, PageUp U+E00E, PageDown U+E00F, ArrowLeft U+E012,
  ArrowUp U+E013, ArrowRight U+E014, ArrowDown U+E015, Space `' '`, one character as itself.
- nav: Chrome's URL rules; `navigate({ wait: 'complete' })` within `NAV_TIMEOUT_MS`; url/title. wait: shared `waitExpression`.
- Background tabs per 0.4. Tests: key table; payloads against a fake client.

### 10. `firefox/inspect.ts`

- inspect: `PAGE_INFO`, `getTree({ root })` frames, `storage.getCookies({ partition: { type: 'context', context } })`
  filtered to frame hosts (names/domain/httpOnly only); script count from sources.
- shot: `captureScreenshot` → `data:image/png;base64,…`.
- sources/source per Parity; ids `d1…dN` in document order; first line
  `(Zen/Firefox: <script> elements and loaded script files only; eval and worker scripts are not listed)`;
  `sourceMappingURL` from the last 500 chars.
- listeners/ax/coverage: the Parity errors. Tests: sources merge/dedupe, error texts.

### 11. Host routing

- Gecko host only: dynamic `import('../firefox/driver.ts')`; a `da` op in `DEVTOOLS_OPS` → `locate` → `handleGecko` → reply,
  same timeout and error shape. Everything else forwarded as today.
- Tests: fake extension (frames over stdin/stdout) + fake BiDi: one forwarded op, one BiDi op, locate failure.

### 12. `da doctor`

- One line per check, `ok`/`FIX: <exact command or click>`; exit 1 if any fix. Works with nothing running.
- Checks: Node ≥ 22.18; `da` on PATH; per detected browser: native manifest present and pointing at an existing launcher
  with the right id/origin; host socket answers; `status` → extension version equals the repo's, `userScriptsAvailable`
  (fix: Chrome "turn on Allow User Scripts" / Gecko "click Grant permissions in the DoAnything page"); Gecko: user.js block
  present (fix: `./install.sh`), remote control reachable (`session.status`; fix: `da start --restart`), unsigned pref when
  the unsigned XPI is used; sync configured or not (info only).
- Tests: each check against fake HOME/sockets.

### 13. Signing, docs

- `firefox:sign` = Gecko build + `web-ext sign --channel unlisted --source-dir extension/.output/firefox-mv3 --artifacts-dir firefox/dist`
  (`WEB_EXT_API_KEY`/`WEB_EXT_API_SECRET` from env, never committed; new version per signing via `/release`); the maintainer
  attaches the XPI to the GitHub release `v<version>`. `firefox/dist/` git-ignored.
- README: "Setup" rewritten around `./install.sh` + `da doctor`, per browser; Zen/Firefox: what is missing
  (listeners/ax/coverage, WS frames, initiator stacks), robot icon while remote control is on, one automation client at a time.
- `agent/SKILL.md`: run `da doctor` on any connection error and follow its FIX lines; `--browser`; Gecko errors and
  alternatives; before `da start --restart` ask the user (it restarts their browser).
- `host/da.ts` HELP: `--browser`, `start`, `doctor`.

### 14. `scripts/e2e-firefox.ts` (`pnpm e2e:firefox`)

- Installed Zen ≥ Gecko 153 (or `FIREFOX_BIN`), temp profile with the user.js block plus the first-run prefs
  (`zen.welcome-screen.seen=true`, `browser.aboutwelcome.enabled=false`, `startup.homepage_welcome_url=""`,
  `browser.startup.homepage_override.mstone="ignore"`; without them Zen opens its welcome wizard and locks the window),
  temp `DOANYTHING_HOME`, isolation per 0.10.
- Start with a free port, `webExtension.install` (temporary), setup through its own BiDi session, `session.end`, then
  drive everything through `da` (one session at a time).
- Covers: doctor; tabs/open/eval/close; watch → local http server fetch/POST → net/req/har/console; inspect; shot;
  click/type/key/nav/wait on a local page; sources/source (inline + external); listeners/ax/coverage errors;
  `da` without `--browser` errors when Chrome e2e host and Zen host both answer; userscripts per 0.7.

## Later option (not in this phase): Firefox DevTools protocol (RDP) for the gaps

Zen ships Firefox's devtools server actors (checked in the installed `omni.ja`): accessibility walker, inspector event
collector, thread (sources, breakpoints), network-event actor, JS tracer. Via `--start-debugger-server` they could give
`listeners`, `ax`, full `sources`, `coverage`, initiator stacks, WebSocket frames. Cost: undocumented protocol that changes
per version, second port, connection prompt. Decide after this phase, with a 1-day spike per op.

## Risks a user should know

- The remote port has no password: any program running as the user can control the browser while remote control is on
  (websites cannot: loopback + Origin check). Chrome's path has no such port.
- `--allow-unsigned` lets Zen install any unsigned add-on, not only DoAnything.
- The robot icon shows in the URL bar while remote control is on.
- **Sites can see automation**: `navigator.webdriver` is `true` while remote control is on (spike 0.2; the pref
  does not change it). Some sites (logins, bot checks) may challenge more. Userscripts are unaffected: start Zen
  normally when remote control is not needed.
- One automation client at a time: Playwright/Selenium against the same browser conflict with `da`.
- Firefox release depends on the maintainer's AMO-signed XPI per version.

## Sources

- MDN userScripts: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts
- MDN browser-compat-data: https://github.com/mdn/browser-compat-data
- Native manifests / messaging: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_manifests , https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging
- Event page keepalive: https://github.com/mozilla-firefox/firefox/blob/main/toolkit/components/extensions/parent/ext-backgroundPage.js
- MV3 migration: https://extensionworkshop.com/documentation/develop/manifest-v3-migration-guide/
- Signing: https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/
- Data consent: https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
- Remote agent source: https://github.com/mozilla-firefox/firefox/tree/main/remote
- Remote security: https://source.firefox.dev/docs/remote/Security.html
- CDP retirement: https://fxdx.dev/cdp-retirement-in-firefox/
- getData: https://fxdx.dev/firefox-webdriver-newsletter-143/ , https://bugzilla.mozilla.org/show_bug.cgi?id=1988955
- Port timeout: https://fxdx.dev/?p=433
- Zen: https://github.com/zen-browser/desktop/blob/dev/configs/common/mozconfig , issues #13214 #10622 #15123 #16446, discussion #8961
- Others: https://github.com/Tampermonkey/tampermonkey-mcp , https://github.com/mozilla/firefox-devtools-mcp , https://github.com/railsblueprint/blueprint-mcp , https://github.com/kstrikis/MCPMonkey
