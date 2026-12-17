#!/bin/sh
# Bundle budget: the gzip size of the start chunk, the module script frontend/dist/index.html loads.
# The threshold lives here and nowhere else; docs/03-performance.md (K12) points here.
# Usage: scripts/bundle-size.sh [--strict] [dist-dir]
#   --strict  exit 1 when the chunk is over the budget (CI only warns until the budget has held for a while)
#   dist-dir defaults to frontend/dist/assets
set -eu

# 150 KiB of gzip, counted in bytes so the comparison is exact. The start chunk measures
# ~118 KiB today; the budget sits close enough that a chunk creeping back in trips the warning.
BUDGET_BYTES=153600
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

# The start chunk is the script index.html loads. Chunk names are not stable (a lazy
# chunk can end up called index-*.js too), so the HTML is the only reliable source.
html="$dist/../index.html"
if [ ! -f "$html" ]; then
	echo "bundle-size: no index.html next to $dist (run 'bun run --cwd frontend build' first)" >&2
	exit 2
fi
entry=$(sed -n 's/.*<script[^>]*src="\([^"]*\)".*/\1/p' "$html" | head -n 1)
if [ -z "$entry" ]; then
	echo "bundle-size: no script src in $html (the build did not produce a start chunk)" >&2
	exit 2
fi
chunk="$dist/$(basename -- "$entry")"
if [ ! -f "$chunk" ]; then
	echo "bundle-size: start chunk $entry from index.html is missing in $dist" >&2
	exit 2
fi

# wc pads its output on some systems, and the arithmetic below needs a plain number.
bytes=$(wc -c < "$chunk" | tr -d '[:space:]')
# gzip -n leaves the file name and the timestamp out of the header, so the same bytes always measure the same.
gzip_bytes=$(gzip -n -c "$chunk" | wc -c | tr -d '[:space:]')

# The bytes are what the budget compares; KiB would only round the number off.
echo "bundle-size: $(basename -- "$chunk") $bytes bytes raw, $gzip_bytes bytes gzip (budget $BUDGET_BYTES bytes)"

if [ "$gzip_bytes" -gt "$BUDGET_BYTES" ]; then
	if [ "$strict" -eq 1 ]; then
		echo "bundle-size: over the budget ($gzip_bytes bytes > $BUDGET_BYTES bytes)" >&2
		exit 1
	fi
	echo "bundle-size: over the budget ($gzip_bytes bytes > $BUDGET_BYTES bytes), warning only" >&2
fi
