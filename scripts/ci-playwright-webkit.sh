#!/bin/sh
# Installs Playwright's WebKit and its system packages; run from frontend/.
# Not `install --with-deps`: that runs its own apt-get for ~220 MB with no time limit, mirror fallback or cache,
# and a trickling mirror then eats the whole job. ci-apt.sh has all three.
set -e
apt="$(dirname "$0")/ci-apt.sh"
"$apt"
# The dry run lists the missing packages, one indented line each, and exits 1 when there are any.
out=$(bunx playwright install-deps --dry-run webkit) || true
pkgs=$(printf '%s\n' "$out" | sed -n 's/^  \([a-z0-9][a-z0-9.+-]*\)$/\1/p')
if [ -n "$pkgs" ]; then
  # Unquoted on purpose: one argument per package.
  "$apt" --no-install-recommends $pkgs
elif ! printf '%s\n' "$out" | grep -q 'All system dependencies are installed'; then
  # Fail here rather than with a WebKit that cannot start in the tests.
  printf 'no package list from playwright:\n%s\n' "$out" >&2
  exit 1
fi
bunx playwright install webkit
