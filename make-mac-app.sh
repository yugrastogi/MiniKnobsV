#!/bin/bash
# Build a portable app and ZIP in dist/; drag the app into Applications to install.
set -euo pipefail
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js to build the app."; exit 1; }
[ "$(uname -s)" = Darwin ] || { echo "Build the Mac app on macOS."; exit 1; }
if [ "${SKIP_NPM_INSTALL:-0}" != 1 ]; then npm ci --omit=dev; fi
BUILD_TMP="$(mktemp -d)"
trap 'rm -rf "$BUILD_TMP"' EXIT
APP="$BUILD_TMP/MiniKnobsV.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app" dist
cp -R server.js package.json package-lock.json public node_modules "$APP/Contents/Resources/app/"
xcrun swiftc -swift-version 5 -module-cache-path "$BUILD_TMP/ModuleCache" -O -framework AppKit -framework CoreImage mac/Main.swift -o "$APP/Contents/MacOS/MiniKnobsV"
cp "$(node -p 'process.execPath')" "$APP/Contents/MacOS/node"
chmod +x "$APP/Contents/MacOS/MiniKnobsV" "$APP/Contents/MacOS/node"
cp mac/Info.plist "$APP/Contents/Info.plist"
ICONSET="$BUILD_TMP/AppIcon.iconset"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z "$s" "$s" mac/icon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z "$((s*2))" "$((s*2))" mac/icon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
node mac/build-icon.js "$ICONSET" "$APP/Contents/Resources/AppIcon.icns"
# Seal every macOS binary before sealing the app. An unsealed Swift executable
# carries a linker signature which Gatekeeper treats as a damaged bundle.
find "$APP/Contents/Resources/app/node_modules" -type f -name '*.node' -print0 | while IFS= read -r -d '' binary; do
  if file "$binary" | grep -q 'Mach-O'; then
    codesign --force --sign - --timestamp=none "$binary"
  fi
done
codesign --force --sign - --timestamp=none "$APP/Contents/MacOS/node"
codesign --force --sign - --timestamp=none "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
# Preserve bundle permissions and resource metadata in the downloadable archive.
ditto -c -k --sequesterRsrc --keepParent "$APP" dist/MiniKnobsV-Mac.zip
ditto "$APP" dist/MiniKnobsV.app
codesign --verify --deep --strict --verbose=2 dist/MiniKnobsV.app
echo "Built dist/MiniKnobsV-Mac.zip. Drag MiniKnobsV.app to Applications. Node.js is bundled."
