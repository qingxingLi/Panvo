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
SHA_PATH="${DMG_PATH}.sha256"
STAGE="$(mktemp -d "$ROOT/dist/.tmp-dmg.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

cp -Rc "$APP" "$STAGE/Panvo.app" 2>/dev/null || ditto "$APP" "$STAGE/Panvo.app"
ln -s /Applications "$STAGE/Applications"

rm -f "$DMG_PATH" "$SHA_PATH"
hdiutil create \
  -volname "Panvo" \
  -srcfolder "$STAGE" \
  -ov \
  -format ULFO \
  "$DMG_PATH"

(cd "$ROOT/dist" && shasum -a 256 "$DMG_NAME" > "${DMG_NAME}.sha256")
SIZE="$(du -sh "$DMG_PATH" | awk '{print $1}')"
SHA="$(awk '{print $1}' "$SHA_PATH")"
echo "安装包已生成: $DMG_PATH ($SIZE)"
echo "SHA-256: $SHA ($SHA_PATH)"
