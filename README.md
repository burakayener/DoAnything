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
da tabs | open <url> | close <tab>
da eval <tab> <code|-> | shot <tab> <out.png>
da ls | cat <id> | write <id> <file|-> | enable|disable|rm <id>
```

## Security

- Only this extension's ID (pinned by a manifest key) can reach the native host.
- The data dir is 0700, the `da` socket 0600; only your user can use it.
- No page-to-extension channel (no `externally_connectable`, no web-accessible resources, no page-facing content script).
- Scripts run in the isolated USER_SCRIPT world by default; `@world main` is opt-in per script.

## Uninstall

`pnpm run uninstall-host` removes the launcher, host manifests, `da` symlink, skill and Codex block (scripts are kept). Remove the extension in Chrome.
