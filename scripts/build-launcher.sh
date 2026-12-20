#!/bin/sh
set -eu
app="dist/REGZA Control.app"
mkdir -p "$app/Contents/MacOS"
cp integrations/muse/launcher/Info.plist "$app/Contents/Info.plist"
swiftc -module-cache-path "${TMPDIR:?}/regza-swift-modules" integrations/muse/launcher/main.swift \
  -o "$app/Contents/MacOS/RegzaLauncher"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
