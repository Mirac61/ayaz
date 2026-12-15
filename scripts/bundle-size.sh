#!/bin/sh
# Bundle budget: the gzip size of the start chunk (frontend/dist/assets/index-*.js).
# The threshold lives here and nowhere else; docs/03-performance.md (K12) points here.
# Usage: scripts/bundle-size.sh [--strict] [dist-dir]
#   --strict  exit 1 when the chunk is over the budget (CI only warns until the budget has held for a while)
#   dist-dir defaults to frontend/dist/assets
set -eu

# 550 KiB of gzip, counted in bytes so the comparison is exact.
BUDGET_BYTES=563200
repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
strict=0
dist="$repo_root/frontend/dist/assets"

while [ $# -gt 0 ]; do
	case "$1" in
	--strict)
		strict=1
		shift
		;;
	-h | --help)
		echo "Usage: scripts/bundle-size.sh [--strict] [dist-dir]"
		exit 0
		;;
	*)
		dist="$1"
		shift
		;;
	esac
done

if [ ! -d "$dist" ]; then
	echo "bundle-size: no build output in $dist (run 'bun run --cwd frontend build' first)" >&2
	exit 2
fi

# The start chunk: the entry file is the one index.html loads, but a build may leave more
# than one index-*.js behind. The budget counts gzip bytes, so the chunk with the largest
# gzip size is the one that matters, not the one with the largest raw file.
chunk=""
chunk_bytes=0
chunk_gzip=0
for file in "$dist"/index-*.js; do
	[ -f "$file" ] || continue
	# wc pads its output on some systems, and the arithmetic below needs a plain number.
	bytes=$(wc -c < "$file" | tr -d '[:space:]')
	gzip_bytes=$(gzip -n -c "$file" | wc -c | tr -d '[:space:]')
	if [ "$gzip_bytes" -gt "$chunk_gzip" ]; then
		chunk="$file"
		chunk_bytes="$bytes"
		chunk_gzip="$gzip_bytes"
	fi
done

if [ -z "$chunk" ]; then
	echo "bundle-size: no index-*.js in $dist (the build did not produce a start chunk)" >&2
	exit 2
fi

# gzip -n leaves the file name and the timestamp out of the header, so the same bytes always measure the same.
gzip_bytes=$chunk_gzip

# The bytes are what the budget compares; KiB would only round the number off.
echo "bundle-size: $(basename "$chunk") $chunk_bytes bytes raw, $gzip_bytes bytes gzip (budget $BUDGET_BYTES bytes)"

if [ "$gzip_bytes" -gt "$BUDGET_BYTES" ]; then
	if [ "$strict" -eq 1 ]; then
		echo "bundle-size: over the budget ($gzip_bytes bytes > $BUDGET_BYTES bytes)" >&2
		exit 1
	fi
	echo "bundle-size: over the budget ($gzip_bytes bytes > $BUDGET_BYTES bytes), warning only" >&2
fi
