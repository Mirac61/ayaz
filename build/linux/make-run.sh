#!/usr/bin/env bash
# Builds a self-extracting .run installer: a shell header plus a tar.gz payload. The header finds the payload by the
# byte offset patched in below, so the result is one file with no external tools (Linux: sh, tail, tar).
# Usage: bash build/linux/make-run.sh <staging-dir> <output-file>
set -euo pipefail

src=${1:-}
out=${2:-}
if [ -z "$src" ] || [ -z "$out" ]; then
  echo "usage: $0 <staging-dir> <output-file>" >&2
  exit 2
fi
if [ ! -d "$src" ]; then
  echo "not a directory: $src" >&2
  exit 1
fi
if [ ! -x "$src/install.sh" ]; then
  echo "missing executable install.sh in $src" >&2
  exit 1
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/ayaz-run.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

tar -czf "$tmp/payload.tar.gz" -C "$src" .

header="$tmp/header.sh"
cat > "$header" <<'EOF'
#!/bin/sh
# Ayaz installer: unpacks its payload into a temporary folder and runs install.sh from there.
set -eu
offset=00000000000000000000
# Shell arithmetic reads a leading zero as octal, so strip the padding before adding one.
offset=${offset#"${offset%%[!0]*}"}
[ -n "$offset" ] || offset=0
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ayaz-install.XXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
tail -c +$((offset + 1)) "$0" | tar -xz -C "$tmp"
status=0
AYAZ_SELF="$0" "$tmp/install.sh" "$@" || status=$?
# Stop here: the shell must not read the binary payload after this line as commands.
exit "$status"
EOF

# The placeholder and the patched number have the same width, so the header keeps its size and the offset stays right.
size=$(wc -c < "$header" | tr -d ' ')
digits=$(printf '%020d' "$size")
sed "s/00000000000000000000/$digits/" "$header" > "$tmp/run.sh"
cat "$tmp/payload.tar.gz" >> "$tmp/run.sh"
chmod +x "$tmp/run.sh"
mv "$tmp/run.sh" "$out"
echo "wrote $out"
