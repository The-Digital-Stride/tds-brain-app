#!/bin/zsh
# Runs the reader tests. Swift Testing ships with the Command Line Tools (not XCTest); where SwiftPM does not
# find its framework folder by itself, these flags point at it. Extra arguments go to `swift test`.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
D="$(xcode-select -p)/Library/Developer"
# The testing macros live in their own plugin folder, which newer tools do not always search.
P="$(xcode-select -p)/usr/lib/swift/host/plugins/testing"
exec swift test -Xswiftc -plugin-path -Xswiftc "$P" -Xswiftc -F"$D/Frameworks" -Xlinker -F"$D/Frameworks" \
  -Xlinker -rpath -Xlinker "$D/Frameworks" -Xlinker -rpath -Xlinker "$D/usr/lib" "$@"
