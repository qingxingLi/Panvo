#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/Panvo.app"
ENTITLEMENTS="$ROOT/scripts/entitlements.mac.plist"

if [ ! -d "$APP" ]; then
  echo "未找到 $APP，请先运行: node scripts/build-app.js"
  exit 1
fi

GIT_HASH="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
BUILT_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
printf '{"gitHash":"%s","builtAt":"%s"}\n' "$GIT_HASH" "$BUILT_AT" > "$ROOT/src/main/build-meta.json"

rsync -a --delete --exclude '.DS_Store' "$ROOT/src/" "$APP/Contents/Resources/app/src/"
if [ -d "$ROOT/extensions" ]; then
  rsync -a --delete --exclude '.DS_Store' "$ROOT/extensions/" "$APP/Contents/Resources/app/extensions/"
fi
if [ -d "$ROOT/patches/electron-chrome-extensions" ] && [ -d "$APP/Contents/Resources/app/node_modules/electron-chrome-extensions/dist" ]; then
  rsync -a --exclude '.DS_Store' "$ROOT/patches/electron-chrome-extensions/" "$APP/Contents/Resources/app/node_modules/electron-chrome-extensions/dist/"
fi
cp "$ROOT/package.json" "$APP/Contents/Resources/app/package.json"
if [ -f "$ROOT/build/icon.icns" ]; then
  cp "$ROOT/build/icon.icns" "$APP/Contents/Resources/icon.icns"
fi
PKG_VER="$(node -p "require('$ROOT/package.json').version" 2>/dev/null || true)"
if [ -n "$PKG_VER" ] && [ -f "$APP/Contents/Info.plist" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $PKG_VER" "$APP/Contents/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $PKG_VER" "$APP/Contents/Info.plist" 2>/dev/null || true
fi

IDS="$(security find-identity -p codesigning 2>/dev/null || true)"
SIGN_ID="${PANVO_SIGN_ID:--}"
IS_RELEASE=0

if [ "$SIGN_ID" = "-" ]; then
  DEV_ID="$(echo "$IDS" | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -n 1 || true)"
  if [ -n "$DEV_ID" ]; then
    SIGN_ID="$DEV_ID"
    IS_RELEASE=1
  elif echo "$IDS" | grep -q '"Panvo Dev"'; then
    SIGN_ID="Panvo Dev"
  elif echo "$IDS" | grep -q '"Cayo Browser Dev"'; then
    SIGN_ID="Cayo Browser Dev"
  fi
elif echo "$SIGN_ID" | grep -q '^Developer ID Application:'; then
  IS_RELEASE=1
fi

SIGN_ARGS=(--force --sign "$SIGN_ID")
if [ -f "$ENTITLEMENTS" ]; then
  SIGN_ARGS+=(--entitlements "$ENTITLEMENTS")
fi
if [ "$IS_RELEASE" -eq 1 ]; then
  SIGN_ARGS+=(--options runtime --timestamp)
fi

# 由内向外逐层签名，避免已弃用的 --deep
if [ -d "$APP/Contents/Frameworks" ]; then
  find "$APP/Contents/Frameworks" \( -name "*.dylib" -o -name "*.node" \) -type f | while read -r bin; do
    codesign "${SIGN_ARGS[@]}" "$bin"
  done
  find "$APP/Contents/Frameworks" -maxdepth 1 \( -name "*.framework" -o -name "*.app" \) | while read -r item; do
    codesign "${SIGN_ARGS[@]}" "$item"
  done
fi
find "$APP/Contents/Resources/app/src" -name "*.node" -type f 2>/dev/null | while read -r bin; do
  codesign "${SIGN_ARGS[@]}" "$bin"
done

codesign "${SIGN_ARGS[@]}" "$APP"
codesign --verify --deep --strict "$APP"
echo "已使用 ${SIGN_ID} 签名同步 Panvo.app 完成。"
