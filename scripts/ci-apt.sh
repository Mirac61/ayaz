#!/bin/sh
# apt on a GitHub runner waits 20 s per index when the regional Ubuntu mirror (Azure, now also EC2) is down, or trickles packages for minutes.
# Try that mirror first, then fall back to the main archive; every step is bounded, so a runner without DNS fails in minutes. Packages are optional: no arguments only prepares apt.
set -e
SOURCES="/etc/apt/sources.list /etc/apt/sources.list.d/* /etc/apt/apt-mirrors.txt"
# Runners have lost plain HTTP to the Ubuntu mirrors for hours; all of them serve HTTPS.
sudo sed -i 's|http://\([a-z0-9.-]*ubuntu\.com\)|https://\1|g' $SOURCES 2>/dev/null || true
# The runner image adds a Microsoft repository for Azure tooling. It started
# answering 403 and one failing index aborts `apt-get update` (exit 100); nothing
# here installs from it, so drop the file that references it.
for f in /etc/apt/sources.list /etc/apt/sources.list.d/*; do
  [ -f "$f" ] || continue
  if grep -q 'packages\.microsoft\.com' "$f" 2>/dev/null; then
    sudo rm -f "$f"
  fi
done
APT="-o Acquire::Retries=3 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15"

# Optional: APT_ARCHIVES points apt at a directory of already downloaded .deb
# files (CI restores it from a cache). Apt then unpacks from there instead of
# downloading again; a version that does not match is downloaded as usual.
# Keep-Downloaded-Packages is forced on: images that set it to false delete the
# .deb right after unpacking, which would leave that directory empty.
if [ -n "${APT_ARCHIVES:-}" ]; then
  mkdir -p "$APT_ARCHIVES/partial"
  APT="$APT -o Dir::Cache::archives=$APT_ARCHIVES -o APT::Keep-Downloaded-Packages=true"
fi
main_archive() {
  sudo sed -i 's|//[a-z0-9.-]*\.archive\.ubuntu\.com|//archive.ubuntu.com|g' $SOURCES 2>/dev/null || true
  timeout 90 sudo apt-get $APT update
}
if ! timeout 60 sudo apt-get $APT update; then
  main_archive
fi
if [ "$#" -gt 0 ]; then
  # Download apart from installing, so a timeout never cuts dpkg off halfway; the retry keeps what already arrived.
  # A healthy mirror delivers 220 MB in under a minute; after 90 s it is trickling.
  if ! timeout 90 sudo apt-get $APT install -y --download-only "$@"; then
    main_archive
    timeout 240 sudo apt-get $APT install -y --download-only "$@"
  fi
  timeout 300 sudo DEBIAN_FRONTEND=noninteractive apt-get $APT install -y "$@"
fi
# CI logs this to show what the cache of the next run can restore.
if [ -n "${APT_ARCHIVES:-}" ]; then
  # apt leaves lock and partial/ readable only by root/_apt, which makes the
  # cache step's tar fail and nothing gets saved; the .deb files are enough.
  sudo rm -rf "$APT_ARCHIVES/lock" "$APT_ARCHIVES/partial"
  echo "apt: $(ls "$APT_ARCHIVES"/*.deb 2>/dev/null | wc -l) .deb files in $APT_ARCHIVES"
fi
