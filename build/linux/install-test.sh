#!/usr/bin/env bash
# Checks the user-scope installer and the self-extracting .run without touching the real home directory.
# Run: bash build/linux/install-test.sh
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ayaz-install-test.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

export HOME="$tmp/home"
mkdir -p "$HOME"

stage="$tmp/stage"
mkdir -p "$stage"
cp "$root/build/linux/install.sh" "$stage/"
printf '#!/bin/sh\necho ayaz\n' > "$stage/ayaz"
chmod +x "$stage/ayaz"
cp "$root/build/linux/ayaz.desktop" "$stage/"
cp "$root/build/appicon.png" "$stage/ayaz.png"
cp "$root/LICENSE" "$stage/"

check_installed() {
  prefix=$1
  test -x "$prefix/bin/ayaz"
  test -f "$prefix/share/applications/ayaz.desktop"
  grep -Fq "Exec=\"$prefix/bin/ayaz\" %f" "$prefix/share/applications/ayaz.desktop"
  test -f "$prefix/share/icons/hicolor/1024x1024/apps/ayaz.png"
  test -f "$prefix/share/licenses/ayaz/LICENSE"
}

check_removed() {
  prefix=$1
  test ! -e "$prefix/bin/ayaz"
  test ! -e "$prefix/share/applications/ayaz.desktop"
  test ! -e "$prefix/share/icons/hicolor/1024x1024/apps/ayaz.png"
  test ! -e "$prefix/share/licenses/ayaz/LICENSE"
}

sh "$stage/install.sh"
check_installed "$HOME/.local"
sh "$stage/install.sh" # idempotent
check_installed "$HOME/.local"
sh "$stage/install.sh" --uninstall
check_removed "$HOME/.local"
sh "$stage/install.sh" --uninstall # idempotent
check_removed "$HOME/.local"

# A custom prefix installs and removes the same files there.
AYAZ_PREFIX="$tmp/prefix" sh "$stage/install.sh"
check_installed "$tmp/prefix"
AYAZ_PREFIX="$tmp/prefix" sh "$stage/install.sh" --uninstall
check_removed "$tmp/prefix"

# The self-extracting installer carries the same payload and works the same way.
bash "$root/build/linux/make-run.sh" "$stage" "$tmp/ayaz.run"
out=$("$tmp/ayaz.run")
check_installed "$HOME/.local"
printf '%s\n' "$out" | grep -Fq "Remove it with: $tmp/ayaz.run --uninstall" # the hint names the file the user still has
"$tmp/ayaz.run" --uninstall
check_removed "$HOME/.local"

# An unknown option fails instead of doing something surprising.
if sh "$stage/install.sh" --nope >/dev/null 2>&1; then
  echo "unknown option was accepted" >&2
  exit 1
fi
if "$tmp/ayaz.run" --nope >/dev/null 2>&1; then
  echo "unknown option was accepted by the .run" >&2
  exit 1
fi

echo "installer tests passed"
