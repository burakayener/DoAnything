#!/bin/sh
# Install or update DoAnything: ./install.sh [--home <dir>] [--user-data-dir <dir>] | --uninstall
set -eu
cd "$(dirname "$0")"
ROOT=$(pwd)
PNPM_VERSION=12.23.0
NODE_MIN="22.18"

die() { echo "error: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "Node.js $NODE_MIN+ is required. Get it from https://nodejs.org or: brew install node / nvm install 22"
# Node runs the TypeScript host directly (type stripping) without flags from 22.18.
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' \
  || die "Node $(node -v) is too old, need $NODE_MIN+ (nvm install 22, or brew install node)"

# corepack is not bundled with Node 25+, so fall back to npx.
pnpm() { if command -v pnpm >/dev/null 2>&1; then command pnpm "$@"; else npx -y "pnpm@$PNPM_VERSION" "$@"; fi; }

case " $* " in *" --uninstall "*) exec node host/install.ts "$@" ;; esac

# Server deps (workerd etc., ~350 MB) are only needed to test/deploy the sync server.
pnpm install --frozen-lockfile --filter '!@doanything/server'
pnpm build
node host/install.ts "$@"

EXT="$ROOT/extension/.output/chrome-mv3"
cat <<MSG

Last step, in Chrome (one time):
  1. Open chrome://extensions and turn on "Developer mode" (top right).
  2. Click "Load unpacked" and pick: $EXT
  3. Open the extension's "Details" and turn on "Allow User Scripts".
After an update (git pull && ./install.sh) click the reload icon on the extension card.
MSG

# Convenience only; skipped in tests (--home) or with NO_OPEN=1, and never fatal.
case " $* " in *" --home "*) NO_OPEN=1 ;; esac
if [ -z "${NO_OPEN:-}" ]; then
  case "$(uname -s)" in
    Darwin) open -a "Google Chrome" "chrome://extensions" 2>/dev/null || true; open -R "$EXT" 2>/dev/null || true ;;
    *) xdg-open "$EXT" >/dev/null 2>&1 || true ;;
  esac
fi
