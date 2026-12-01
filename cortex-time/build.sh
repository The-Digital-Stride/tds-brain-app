#!/bin/zsh
# Builds "Cortex Time.app" into a staging folder: ./build.sh [staging-folder]   (default: ./dist)
#
# A manual dev build. It never installs the app and never touches login items; installing is the Cortex
# install button's job. Runs with a fixed, system-only PATH and ignores any SIGN_IDENTITY in the caller's
# environment, so nothing can swap in a different compiler or signer.
#
# Signing: the self-signed "Cortex Time Dev" identity is used when it is in the login keychain (make it once
# with ./make-signing-identity.sh). Without it the app is ad-hoc signed, which is fine for a manual dev build
# only: macOS treats every ad-hoc rebuild as a new app.
# Re-run once under a clean environment so nothing inherited (SWIFT_EXEC, PATH, ...) can swap the tools.
[ -z "${CT_CLEAN_ENV:-}" ] && exec env -i CT_CLEAN_ENV=1 HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/zsh "${0:A}" "$@"
set -euo pipefail
cd "$(dirname "$0")"
unset SIGN_IDENTITY DEVELOPER_DIR SDKROOT TOOLCHAINS
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"

STAGE="${1:-dist}"
VERSION="$(tr -d '[:space:]' < VERSION)"

swift build -c release

# App icon: rendered from Tools/make-icon.swift when missing or when the script changed.
if [ ! -f Resources/AppIcon.icns ] || [ Tools/make-icon.swift -nt Resources/AppIcon.icns ]; then
  ICONSET="$(mktemp -d)/AppIcon.iconset"
  swift Tools/make-icon.swift "$ICONSET" > /dev/null
  iconutil -c icns -o Resources/AppIcon.icns "$ICONSET"
  rm -rf "$(dirname "$ICONSET")"
fi

APP="$STAGE/Cortex Time.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/CortexTime "$APP/Contents/MacOS/cortex-time"
cp Resources/Info.plist "$APP/Contents/Info.plist"
cp Resources/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"

# Sign by certificate hash rather than name, so a duplicate certificate can never make the identity ambiguous.
IDENTITY=$(security find-identity -v -p codesigning 2>/dev/null | awk '/"Cortex Time Dev"/ { print $2; exit }' || true)
if [ -n "$IDENTITY" ]; then
  codesign --force --sign "$IDENTITY" --identifier uk.co.thedigitalstride.cortex-time "$APP"
  echo "Signed with the Cortex Time Dev identity."
else
  codesign --force --sign - --identifier uk.co.thedigitalstride.cortex-time "$APP"
  echo "No Cortex Time Dev identity found: signed ad-hoc. That is for a manual dev build only."
fi
echo "Built $APP (version $VERSION)"
