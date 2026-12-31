#!/bin/zsh
# Packs the app into build/LifeIsMusic.dmg with the window to drag it into Applications.
#
#   tools/make-dmg.sh build/LifeIsMusic.app
set -euo pipefail
app="${1:A}"
cd "${0:A:h}/.."

image=build/LifeIsMusic.dmg
work=$(mktemp -d)
volume="$work/LifeIsMusic"
trap 'hdiutil detach "$volume" -quiet 2>/dev/null || true; rm -rf "$work"' EXIT

# A disk that can be written to, to put the files and the layout of the window on it.
hdiutil create "$work/draft.dmg" -size 60m -fs HFS+ -volname LifeIsMusic -quiet
mkdir "$volume"
hdiutil attach "$work/draft.dmg" -mountpoint "$volume" -nobrowse -noautoopen -quiet

ditto "$app" "$volume/LifeIsMusic.app"
ln -s /Applications "$volume/Applications"
mkdir "$volume/.background"
cp tools/dmg/background.png "$volume/.background/"
cp Resources/AppIcon.icns "$volume/.VolumeIcon.icns"
xcrun SetFile -a C "$volume"
swift tools/dmg/layout.swift "$volume"
rm -rf "$volume/.fseventsd"
hdiutil detach "$volume" -quiet

rm -f "$image"
hdiutil convert "$work/draft.dmg" -format ULMO -o "$image" -quiet
echo "Built $image"
shasum -a 256 "$image"
