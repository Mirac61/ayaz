#!/bin/sh
# Installs Ayaz for the current user under ~/.local: binary, app-menu entry and icon. No root, no package manager.
# Run it from the .run installer (./ayaz-linux-amd64.run) or next to an unpacked binary.
set -eu

usage() {
  cat <<'EOF'
Usage: install.sh [--uninstall] [--help]

Installs Ayaz for the current user:
  $AYAZ_PREFIX/bin/ayaz
  $AYAZ_PREFIX/share/applications/ayaz.desktop
  $AYAZ_PREFIX/share/icons/hicolor/1024x1024/apps/ayaz.png
  $AYAZ_PREFIX/share/licenses/ayaz/LICENSE

$AYAZ_PREFIX defaults to ~/.local.

  --uninstall   Remove those files; the settings in the config folder stay.
  --help        Show this text.
EOF
}

uninstall=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) uninstall=1 ;;
    --help|-h) usage; exit 0 ;;
    *)
      echo "Unknown option: $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

# A user-scope install must not end up in /root by accident.
if [ "$(id -u)" -eq 0 ] && [ -z "${AYAZ_PREFIX:-}" ]; then
  echo "Run this as your own user, not with sudo: Ayaz installs into your home folder." >&2
  exit 1
fi

src=$(cd "$(dirname "$0")" && pwd)
self=${AYAZ_SELF:-$0} # the .run sets this, so the hint names the file the user still has
prefix=${AYAZ_PREFIX:-"$HOME/.local"}
bin="$prefix/bin"
apps="$prefix/share/applications"
icons="$prefix/share/icons/hicolor/1024x1024/apps"
docs="$prefix/share/licenses/ayaz"

if [ "$uninstall" = 1 ]; then
  rm -f "$bin/ayaz" "$apps/ayaz.desktop" "$icons/ayaz.png" "$docs/LICENSE"
  rmdir "$docs" 2>/dev/null || true
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$apps" >/dev/null 2>&1 || true
  fi
  echo "Removed Ayaz from $prefix."
  exit 0
fi

for f in ayaz ayaz.desktop ayaz.png LICENSE; do
  if [ ! -f "$src/$f" ]; then
    echo "Missing $f next to this script; use the complete .run installer." >&2
    exit 1
  fi
done

mkdir -p "$bin" "$apps" "$icons" "$docs"
# Write next to the target and rename, so an interrupted copy never leaves a half binary in place.
cp "$src/ayaz" "$bin/.ayaz.new"
chmod 755 "$bin/.ayaz.new"
mv "$bin/.ayaz.new" "$bin/ayaz"
# The menu must start the binary even when ~/.local/bin is not on the desktop session's PATH.
awk -v path="$bin/ayaz" '/^Exec=/ { print "Exec=\"" path "\" %f"; next } { print }' \
  "$src/ayaz.desktop" > "$apps/ayaz.desktop"
cp "$src/ayaz.png" "$icons/ayaz.png"
cp "$src/LICENSE" "$docs/LICENSE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$apps" >/dev/null 2>&1 || true
fi
if command -v gtk4-update-icon-cache >/dev/null 2>&1; then
  gtk4-update-icon-cache -q -t -f "$prefix/share/icons/hicolor" >/dev/null 2>&1 || true
elif command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f "$prefix/share/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Installed Ayaz to $bin/ayaz."
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo "Add $bin to PATH to run 'ayaz' from a terminal." ;;
esac
echo "Start it from the app menu or run $bin/ayaz. Remove it with: $self --uninstall"
