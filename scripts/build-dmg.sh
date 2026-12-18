#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/Panvo.app"

if [ ! -d "$APP" ]; then
  node "$ROOT/scripts/build-app.js"
else
  bash "$ROOT/scripts/sign-dev.sh"
fi

VER="$(node -p "require('$ROOT/package.json').version")"
DMG_NAME="Panvo-${VER}-arm64.dmg"
DMG_PATH="$ROOT/dist/$DMG_NAME"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/panvo-dmg.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

ditto "$APP" "$STAGE/Panvo.app"
ln -s /Applications "$STAGE/Applications"

rm -f "$DMG_PATH"
hdiutil create \
  -volname "Panvo" \
  -srcfolder "$STAGE" \
  -ov \
  -format UDZO \
  "$DMG_PATH"

SIZE="$(du -sh "$DMG_PATH" | awk '{print $1}')"
echo "安装包已生成: $DMG_PATH ($SIZE)"
