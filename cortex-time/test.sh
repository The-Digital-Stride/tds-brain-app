#!/bin/zsh
# Runs the reader tests. Swift Testing ships with the Command Line Tools (not XCTest); where SwiftPM does not
# find its framework folder by itself, these flags point at it. Extra arguments go to `swift test`.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
D="$(xcode-select -p)/Library/Developer"
exec swift test -Xswiftc -F"$D/Frameworks" -Xlinker -F"$D/Frameworks" \
  -Xlinker -rpath -Xlinker "$D/Frameworks" -Xlinker -rpath -Xlinker "$D/usr/lib" "$@"
