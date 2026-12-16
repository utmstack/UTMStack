#!/usr/bin/env bash
set -euo pipefail

DEST="${MIRROR_DEST:-ghcr.io/utmstack/utmstack}"
LIST="$(cd "$(dirname "$0")/.." && pwd)/.github/mirrored-images.json"
ONLY="${2:-}"

mode=push
[ "${1:-}" = "--check" ] && mode=check

jq -r '.[] | "\(.name) \(.source) \(.tag)"' "$LIST" | while read -r name source tag; do
  [ -n "$ONLY" ] && [ "$ONLY" != "$name" ] && continue
  target="$DEST/$name:$tag"
  if [ "$mode" = check ]; then
    echo "== $target"
    docker buildx imagetools inspect "$target" | grep -E "^Digest|Platform" || echo "missing"
    continue
  fi
  echo "== $source:$tag -> $target"
  docker buildx imagetools create --tag "$target" "$source:$tag"
  docker buildx imagetools inspect "$target" | grep -E "^Digest|Platform"
done
