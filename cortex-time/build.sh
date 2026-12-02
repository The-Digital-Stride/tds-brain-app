#!/bin/zsh
# Builds "Cortex Time.app" into a staging folder: ./build.sh [staging-folder]   (default: ./dist)
#
# Builds, signs and stages. It never installs the app and never touches login items; installing is the Cortex
# install button's job (server/cortex-time). Runs with a fixed, system-only PATH and ignores any SIGN_IDENTITY
# in the caller's environment, so nothing can swap in a different compiler or signer.
#
# Usage: ./build.sh [--require-identity] [staging-folder]   (staging folder: an absolute path; default ./dist)
#
# Signing: the self-signed "Cortex Time Dev" identity is used when it is in the login keychain (make it once
# with ./make-signing-identity.sh), found with `security find-identity -p codesigning` WITHOUT -v (the identity
# is not trusted, by design) and used by its SHA-1 hash. The first codesign asks for the login password once per
# Mac; the person may take minutes, so the caller allows up to 15 minutes.
# Without an identity the app is ad-hoc signed, which is fine for a manual dev build only: macOS treats every
# ad-hoc rebuild as a new app. The install passes --require-identity: with no identity the script then exits 64
# and signs nothing; a failed codesign exits 65.
# Re-run once under a clean environment so nothing inherited (SWIFT_EXEC, PATH, ...) can swap the tools.
[ -z "${CT_CLEAN_ENV:-}" ] && exec env -i CT_CLEAN_ENV=1 HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/zsh "${0:A}" "$@"
set -euo pipefail
cd "$(dirname "$0")"
unset SIGN_IDENTITY DEVELOPER_DIR SDKROOT TOOLCHAINS
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"

REQUIRE_IDENTITY=0
STAGE=""
for arg in "$@"; do
  case "$arg" in
    --require-identity) REQUIRE_IDENTITY=1 ;;
    *) STAGE="$arg" ;;
  esac
done
STAGE="${STAGE:-dist}"
VERSION="$(tr -d '[:space:]' < VERSION)"

swift build -c release

# App icon: the tracked Resources/AppIcon.icns. When it is missing it is rendered into a temporary folder from
# Tools/make-icon.swift, never into the repo: the installed copy is a git clone, and a changed tracked file would
# stop Cortex updating ("local changes").
ICON="Resources/AppIcon.icns"
ICON_TMP=""
if [ ! -f "$ICON" ]; then
  ICON_TMP="$(mktemp -d)"
  swift Tools/make-icon.swift "$ICON_TMP/AppIcon.iconset" > /dev/null
  iconutil -c icns -o "$ICON_TMP/AppIcon.icns" "$ICON_TMP/AppIcon.iconset"
  ICON="$ICON_TMP/AppIcon.icns"
fi

APP="$STAGE/Cortex Time.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/CortexTime "$APP/Contents/MacOS/cortex-time"
cp Resources/Info.plist "$APP/Contents/Info.plist"
cp "$ICON" "$APP/Contents/Resources/AppIcon.icns"
[ -n "$ICON_TMP" ] && rm -rf "$ICON_TMP"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"

# Sign by certificate hash rather than name, so a duplicate certificate can never make the identity ambiguous.
# No -v: an untrusted self-signed identity is listed only without it, and signing works untrusted.
IDENTITY=$(security find-identity -p codesigning 2>/dev/null | awk '/"Cortex Time Dev"/ { print $2; exit }' || true)
if [ -n "$IDENTITY" ]; then
  echo "CT-STAGE signing"
  if ! codesign --force --sign "$IDENTITY" --identifier uk.co.thedigitalstride.cortex-time "$APP"; then
    echo "codesign failed with the Cortex Time Dev identity." >&2
    exit 65
  fi
  echo "Signed with the Cortex Time Dev identity."
elif [ "$REQUIRE_IDENTITY" = 1 ]; then
  echo "No Cortex Time Dev identity found, and --require-identity is set: nothing was signed." >&2
  exit 64
else
  codesign --force --sign - --identifier uk.co.thedigitalstride.cortex-time "$APP"
  echo "No Cortex Time Dev identity found: signed ad-hoc. That is for a manual dev build only."
fi
echo "Built $APP (version $VERSION)"
