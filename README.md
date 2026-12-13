# DoAnything

Tell your coding agent (Claude Code, Codex, ...) "on site X I want Y". It inspects the live page in your own Chrome through the `da` CLI, writes a userscript, and the extension applies it immediately and on every later visit.

## Quick start

Requires Node 22.18+ and Chrome (macOS or Linux). pnpm is fetched automatically if missing.

```sh
git clone <this repo> && cd DoAnything
./install.sh
```

Then, once, in Chrome (the script opens `chrome://extensions` and shows the folder on macOS):

1. Turn on "Developer mode".
2. "Load unpacked" and pick `extension/.output/chrome-mv3`.
3. In the extension's details, turn on "Allow User Scripts".

Update: `git pull && ./install.sh`, then reload the extension. Uninstall: `./install.sh --uninstall`.
Options (passed through): `--user-data-dir <dir>` to also register the host for a custom Chrome profile dir, `--home <dir>` to install into another home. `NO_OPEN=1` skips opening Chrome/Finder.

## Usage

Just ask your agent, e.g. "on youtube.com make titles use a serif font". The installed skill (`agent/SKILL.md`) does the rest. Scripts are plain files in `~/.doanything/scripts`; the popup and manager page also edit them.

Tampermonkey scripts run too: open a script's https `.user.js` link (for example the install button on greasyfork.org) and DoAnything shows what it can do before you install it. Most `GM_*` functions, `@require`, `@resource`, `@include` and `@connect` are supported; see the skill for the list.

## `da` commands

```
page:     da tabs | open <url> | close <tab> | eval <tab> <code|-> | shot <tab> <out.png> | inspect <tab> | ax <tab> [selector]
network:  da watch <tab> [--reload] | unwatch <tab> | net <tab> [--all] [--grep re] [--json] | req <tab> <n> [--raw]
          da har <tab> <out.har> | console <tab> | net-diff <a.json> <b.json>
code:     da listeners <tab> <selector> | sources <tab> | source <tab> <id|url> [--grep re] | coverage start|stop <tab>
actions:  da click <tab> <selector> | type <tab> <selector> <text|-> | key <tab> <key> | nav <tab> <url> | wait <tab> <selector> [ms]
scripts:  da ls | cat <id> | write <id> <file|-> | enable|disable|rm <id>
```

### Debugging infobar

`watch`, `inspect`, `listeners`, `coverage` and the actions use the Chrome debugger API, so Chrome shows a yellow "DoAnything started debugging this browser" bar while attached. Run `da unwatch <tab>` when done; sessions also detach automatically after idle. If you launch Chrome with `--silent-debugger-extension-api`, the bar is hidden.

## Sync across computers

Optional. Your scripts sync through a tiny server you own (a Cloudflare Worker + D1 database, free tier is plenty). Nothing is shared with anyone else.

On the first computer:

```sh
pnpm install                                    # the server tooling is not installed by ./install.sh
pnpm --filter @doanything/server exec cf login  # once: log in to your Cloudflare account (a free account works)
pnpm run sync:deploy                            # deploys the Worker, creates the database, makes a token
```

`sync:deploy` writes the server URL and token to `~/.doanything/sync.json` (0600) and prints the URL. Rerunning it redeploys the code and keeps the token; `--rotate` makes a new one.

On every other computer, after `./install.sh`:

```sh
da sync setup <url>      # paste the token (from sync.json on the first computer) when asked
```

`da sync` syncs once and `da sync status` shows the last result. Once configured, the host also syncs on start, shortly after a local change, and every 60 seconds while Chrome is running.

If a script was edited on two computers before they synced, the other computer's version wins at `<id>` and your edit is kept as a disabled `<id>-conflict` script. Compare them, keep one, delete the other.

The token gives full read and write access to your scripts, and scripts run on every site you match, so treat it like a password and keep `sync.json` private.

## Security

- Only this extension's ID (pinned by a manifest key) can reach the native host.
- The data dir is 0700, the `da` socket 0600; only your user can use it.
- No page-to-extension channel (no `externally_connectable`, no web-accessible resources, no page-facing content script).
- Scripts run in the isolated USER_SCRIPT world by default; `@world main` is opt-in per script.
- Tampermonkey scripts: a script whose `@grant` needs the extension (storage, requests, tabs, notifications, menu, downloads) runs in its own user-script world and proves which script it is with an HMAC token only that world holds; each call is checked against its `@grant` list. Such grants are refused for `@world main`, where the page could reach them.
- `GM_xmlhttpRequest` and `GM_download` reach only the page's own host and the hosts in `@connect`. Requests follow no redirect, and `*` never covers localhost or private-network addresses (list those by name).
- `@require` and `@resource` are https only on every redirect hop, never local addresses, capped at 2 MB, downloaded once and pinned (`#sha256=` checked); nothing is fetched for a script that is off.
- Opening an https `.user.js` link shows an install page listing what the script can do; it installs turned off and marked "Not reviewed" until your agent records a verdict with `da review`. Updates are found daily and never applied without that page.

## Uninstall

`pnpm run uninstall-host` removes the launcher, host manifests, `da` symlink, skill and Codex block (scripts are kept). Remove the extension in Chrome.

## Development

Run `pnpm install` once (this also installs the server package). Checks: `pnpm test`, `pnpm typecheck`, `pnpm test:server`, `pnpm typecheck:server`. `pnpm run e2e:sync` runs a two-home sync round trip against your deployed server (temp homes, your real scripts are untouched).
