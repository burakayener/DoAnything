---
title: Chrome
description: Load the DoAnything extension in Chrome and allow user scripts.
---

`install.sh` registers the native host and, on macOS, opens `chrome://extensions` and shows the extension folder. Then, once:

1. Turn on **Developer mode** (top right of `chrome://extensions`).
2. Click **Load unpacked** and pick `~/.doanything/app/extension/.output/chrome-mv3` (in a clone: `extension/.output/chrome-mv3`).
3. Open the extension's **Details** and turn on **Allow User Scripts**.

Run `da doctor`: every `chrome` line should be `✓`, and `da tabs` lists your open tabs.

## The debugging bar

`watch`, `inspect`, `listeners`, `coverage` and the actions (`click`, `type`, `key`, `nav`, `wait`) use Chrome's debugger API, so Chrome shows a "DoAnything started debugging this browser" bar while attached. `da unwatch <tab>` detaches; sessions also detach after 2 minutes idle, or 15 minutes while watching. Chrome started with `--silent-debugger-extension-api` hides the bar.

## Other Chrome profiles

`install.sh --user-data-dir <dir>` also registers the host for a Chrome profile directory other than the default.

## Updating

After rerunning the installer, reload the extension in `chrome://extensions`. `da doctor` reports an extension version that differs from the installed release.
