#!/bin/bash
set -eu
cd -P -- "$(dirname -- "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  printf '%s\n' 'Rebuilding requires Node.js 22.18 or newer. To preview, just open review.html.' >&2
  exit 1
fi
if [ "${1:-}" = "--check" ]; then
  exec node source/tools/package_mock.mjs --check
fi
node source/tools/package_mock.mjs --platform macos --out build --prepare
printf '%s\n' 'Package created in the build folder.'
