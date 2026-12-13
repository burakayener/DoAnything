#!/bin/sh
# Install or update DoAnything: ./install.sh [--home <dir>] [--user-data-dir <dir>] [--allow-unsigned] | --uninstall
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

VERSION=$(node -p 'require("./extension/package.json").version')
URL=$(git remote get-url origin 2>/dev/null | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##') || URL=""
REL="$URL/releases/download/v$VERSION"
# Tests (--home) download nothing and open nothing.
HOME_GIVEN=""
case " $* " in *" --home "*) HOME_GIVEN=1; NO_OPEN=1 ;; esac

# The release's prebuilt extension when the extension sources match tag v$VERSION; otherwise (local changes) build here.
PREBUILT=""
ZIP="$ROOT/extension/.output/chrome.zip"
mkdir -p extension/.output
if [ -z "$HOME_GIVEN" ] && [ -n "$URL" ] && git diff --quiet "v$VERSION" -- extension shared pnpm-lock.yaml 2>/dev/null \
  && curl -fsSL -o "$ZIP" "$REL/doanything-$VERSION-chrome.zip" 2>/dev/null; then
  rm -rf extension/.output/chrome-mv3
  unzip -q "$ZIP" -d extension/.output/chrome-mv3
  PREBUILT=1
  echo "Using the prebuilt v$VERSION release."
else
  # Server deps (workerd etc., ~350 MB) are only needed to test/deploy the sync server.
  pnpm install --frozen-lockfile --filter '!@doanything/server'
  pnpm build
fi
rm -f "$ZIP"

# Browsers found (same detection as host/install.ts): chrome via its data dir, gecko via firefox/apps.ts.
has() { echo "$GECKO" | grep -qx "$1"; }
GECKO=$(node -e 'import("./firefox/apps.ts").then(m=>{for(const a of m.installed())console.log(a.app)})')
UNSIGNED=""
case " $* " in *" --allow-unsigned "*) UNSIGNED=1 ;; esac
if has zen && [ -z "$UNSIGNED" ] && [ -t 0 ] && [ -t 1 ]; then
  printf 'Allow unsigned add-ons in Zen? DoAnything is not signed by Mozilla [Y/n] '
  read -r ANS || ANS=n
  case "$ANS" in n|N|no|No) ;; *) UNSIGNED=1 ;; esac
fi
node host/install.ts "$@" ${UNSIGNED:+--allow-unsigned}

XPI="$ROOT/firefox/dist/doanything-$VERSION-unsigned.xpi"
SIGNED="$ROOT/firefox/dist/doanything-$VERSION.xpi"
if [ -n "$GECKO" ]; then
  mkdir -p firefox/dist
  rm -f "$XPI" "$SIGNED"
  [ -n "$HOME_GIVEN" ] || [ -z "$URL" ] || curl -fsSL -o "$SIGNED" "$REL/doanything-$VERSION.xpi" 2>/dev/null || rm -f "$SIGNED"
  if [ -n "$PREBUILT" ]; then
    [ -f "$SIGNED" ] || die "could not download $REL/doanything-$VERSION.xpi"
    XPI=$SIGNED # nothing built here, so Zen takes the signed build too
  else
    (cd extension/.output/firefox-mv3 && zip -qr "$XPI" .)
  fi
fi

EXT="$ROOT/extension/.output/chrome-mv3"
# Chrome steps unless only Gecko browsers are present.
CHROME=1
if [ -n "$GECKO" ] && [ ! -d "/Applications/Google Chrome.app" ] && ! command -v google-chrome >/dev/null 2>&1 && ! command -v chromium >/dev/null 2>&1; then CHROME=""; fi
[ -z "$CHROME" ] || cat <<MSG

Chrome, last step (one time):
  1. Open chrome://extensions and turn on "Developer mode" (top right).
  2. Click "Load unpacked" and pick: $EXT
  3. Open the extension's "Details" and turn on "Allow User Scripts".
After an update (git pull && ./install.sh) click the reload icon on the extension card.
MSG

# Convenience only; skipped in tests (--home) or with NO_OPEN=1, and never fatal.
if has zen && [ -z "$HOME_GIVEN" ] && [ -t 0 ] && [ -t 1 ]; then
  echo
  node host/da.ts start zen --restart --install "$XPI" || echo "Retry: da start zen --restart --install \"$XPI\""
elif has zen; then
  cat <<MSG

Zen: quit it if it is running, then:
  da start zen --restart --install "$XPI"
MSG
fi

if has firefox; then
  if [ -f "$SIGNED" ]; then
    printf '\nFirefox: open the signed add-on: open -a Firefox "%s"\n' "$SIGNED"
  else
    [ -n "$HOME_GIVEN" ] || echo "no signed build for $VERSION; maintainers: push tag v$VERSION to release it"
  fi
fi

if [ -z "${NO_OPEN:-}" ] && [ -n "$CHROME" ]; then
  case "$(uname -s)" in
    Darwin) open -a "Google Chrome" "chrome://extensions" 2>/dev/null || true; open -R "$EXT" 2>/dev/null || true ;;
    *) xdg-open "$EXT" >/dev/null 2>&1 || true ;;
  esac
fi

echo
echo "Then run: da doctor"
