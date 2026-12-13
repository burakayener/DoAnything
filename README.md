# DoAnything

Tell your coding agent (Claude Code, Codex, ...) "on site X I want Y". It inspects the live page in your own Chrome through the `da` CLI, writes a userscript, and the extension applies it immediately and on every later visit.

## Setup

```sh
pnpm install
pnpm build
pnpm run install-host
```

Then in `chrome://extensions`: enable Developer mode, "Load unpacked" `extension/.output/chrome-mv3`, and turn on "Allow User Scripts" on the extension's details page. Options: `--user-data-dir <dir>` to also register the host for a custom Chrome profile dir.

## Usage

Just ask your agent, e.g. "on youtube.com make titles use a serif font". The installed skill (`agent/SKILL.md`) does the rest. Scripts are plain files in `~/.doanything/scripts`; the popup and manager page also edit them.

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

## Security

- Only this extension's ID (pinned by a manifest key) can reach the native host.
- The data dir is 0700, the `da` socket 0600; only your user can use it.
- No page-to-extension channel (no `externally_connectable`, no web-accessible resources, no page-facing content script).
- Scripts run in the isolated USER_SCRIPT world by default; `@world main` is opt-in per script.

## Uninstall

`pnpm run uninstall-host` removes the launcher, host manifests, `da` symlink, skill and Codex block (scripts are kept). Remove the extension in Chrome.
