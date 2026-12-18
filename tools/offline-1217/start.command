#!/bin/bash
set -eu
cd -P -- "$(dirname -- "$0")"
for page in review.html index.html mobile.html; do
  if [ ! -s "$page" ]; then
    printf '%s\n' "Please extract the whole ZIP. Missing file: $page" >&2
    exit 1
  fi
done
if [ "${1:-}" = "--check" ]; then
  printf '%s\n' 'Sandex 360: three offline pages found.'
  exit 0
fi
exec /usr/bin/open "$PWD/review.html"
