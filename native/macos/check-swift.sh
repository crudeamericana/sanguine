#!/usr/bin/env bash
# Report every Swift wrapper's typecheck result rather than stopping at first failure.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)" || exit 2
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64 || exit 2
swiftc --version || exit 2
node "$ROOT/tools/design/generate-native-theme.mjs" --check || exit 2
status=0
check() {
  local file="$1"; shift
  printf '\nTypechecking %s\n' "$file"
  swiftc -swift-version 5 -target arm64-apple-macos15.0 -typecheck "$@" "$ROOT/native/macos/$file" || status=1
}
check launcher.swift -D PARADISE_INLINE_CANVAS -D PARADISE_HOSTED_COMMUNITY -D PARADISE_HOSTED_AGENT -D PARADISE_LOCAL_SEARCH -framework AppKit -framework AVKit -framework AVFoundation -framework WebKit -framework CryptoKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/phase3-tools.swift" "$ROOT/native/macos/social-local.swift" "$ROOT/native/macos/living-profile-view.swift" "$ROOT/native/macos/companion.swift" "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/paradise-search.swift" "$ROOT/native/macos/paradise-exact-review.swift"
check terminal.swift -framework AppKit "$ROOT/native/macos/paradise-theme.swift"
check phase3-tools.swift -framework AppKit -framework AVKit -framework AVFoundation -framework WebKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/paradise-exact-review.swift"
check node-control.swift -framework AppKit "$ROOT/native/macos/paradise-theme.swift"
check social-local.swift -framework AppKit -framework AVFoundation -framework CryptoKit "$ROOT/native/macos/living-profile-view.swift" "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-exact-review.swift"
check companion.swift -framework AppKit "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift"
check chatgpt-credential.swift -framework Security
exit "$status"
