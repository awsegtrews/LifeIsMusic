#!/bin/zsh
# Builds LifeIsMusic.app into the "build" folder. Only Xcode is needed.
#
#   ./build.sh            release build
#   ./build.sh --debug    with the test harness, see Sources/Debug/Harness.swift
#   ./build.sh --dmg      release build and a disk image to share it
set -euo pipefail
cd "${0:A:h}"

target=arm64-apple-macos26.0
app=build/LifeIsMusic.app
flags=(-O)
if [[ "${1:-}" == --debug ]]; then
  app=build/debug/LifeIsMusic.app
  flags+=(-D DEBUG)
fi

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

swiftc $flags -parse-as-library -target $target Sources/**/*.swift -o "$app/Contents/MacOS/LifeIsMusic"
cp Resources/Info.plist "$app/Contents/"
cp -R Resources/AppIcon.icns Resources/*.lproj web "$app/Contents/Resources/"
find "$app" -name .DS_Store -delete
codesign --force --sign - "$app"
echo "Built $app"

if [[ "${1:-}" == --dmg ]]; then
  tools/make-dmg.sh "$app"
fi
