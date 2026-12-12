#!/usr/bin/env bash
set -euo pipefail

# Usage: ./scripts/release-local.sh [vX.Y.Z]
TAG="${1:-}"

if [[ -z "$TAG" ]]; then
  echo "Error: Tag version required. Example: ./scripts/release-local.sh v0.2.2"
  exit 1
fi

VERSION="${TAG#v}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Releasing Ayaz $TAG ($VERSION)..."

# Only the Windows build gets $VERSION injected via ldflags; the macOS and Linux
# binaries embed app/version.go, which release-please bumps on main.
GO_VERSION="$(sed -n 's/.*AppVersion = "\([^"]*\)".*/\1/p' app/version.go)"
if [[ "$GO_VERSION" != "$VERSION" ]]; then
  echo "Warning: app/version.go is $GO_VERSION, not $VERSION. macOS/Linux binaries will report $GO_VERSION."
fi

# Ensure dist directory is clean
rm -rf dist
mkdir -p dist bin

echo "==> 1. Building frontend..."
(cd frontend && bun install --frozen-lockfile && bun run build)

echo "==> 2. Building macOS package and dmg..."
wails3 task darwin:package
COPYFILE_DISABLE=1 ditto -c -k --keepParent --norsrc bin/ayaz.app dist/ayaz-macos-arm64.zip
wails3 task darwin:create:dmg
cp bin/ayaz.dmg dist/ayaz-macos-arm64.dmg

echo "==> 3. Cross-compiling Windows (amd64)..."
# The task injects $VERSION into the exe and the installer (user scope, no UAC).
if command -v makensis >/dev/null 2>&1; then
  wails3 task windows:create:nsis:installer ARCH=amd64 VERSION="$VERSION"
  cp bin/ayaz-amd64-installer.exe dist/ayaz-windows-amd64-setup.exe
else
  echo "==> Skipping Windows setup.exe: makensis not found (brew install makensis)."
  wails3 task windows:build ARCH=amd64 VERSION="$VERSION"
fi
(cd bin && zip -q -9 ../dist/ayaz-windows-amd64.zip ayaz.exe)

echo "==> 4. Building Linux packages (amd64)..."
# Cross-compiling the CGO Linux binary needs Docker with the wails-cross image.
if docker info >/dev/null 2>&1 && docker image inspect wails-cross >/dev/null 2>&1; then
  wails3 task linux:build ARCH=amd64
  GOARCH=amd64 wails3 task linux:generate:dotdesktop linux:generate:deb linux:generate:rpm VERSION="$VERSION"
  cp bin/ayaz.deb dist/ayaz-linux-amd64.deb
  cp bin/ayaz.rpm dist/ayaz-linux-amd64.rpm
  (
    stage=$(mktemp -d)
    trap 'rm -rf "$stage"' EXIT
    cp bin/ayaz build/linux/ayaz.desktop build/linux/install.sh LICENSE "$stage/"
    cp build/appicon.png "$stage/ayaz.png"
    bash build/linux/make-run.sh "$stage" dist/ayaz-linux-amd64.run
  )
  tar -czf dist/ayaz-linux-amd64.tar.gz -C bin ayaz
else
  echo "==> Skipping Linux .deb/.rpm/tar.gz: Docker with the wails-cross image is required (task setup:docker)."
fi

echo "==> 5. Generating SHA256SUMS..."
(cd dist && shasum -a 256 * > SHA256SUMS)

echo "==> Built artifacts in dist/:"
ls -lh dist/
cat dist/SHA256SUMS

echo ""
read -r -p "Publish release $TAG to GitHub? [y/N] " confirm
if [[ "$confirm" =~ ^[Yy]$ ]]; then
  echo "==> Tagging and pushing git tag..."
  if ! git rev-parse "$TAG" >/dev/null 2>&1; then
    git tag -a "$TAG" -m "Release $TAG"
  fi
  git push origin "$TAG" || true

  echo "==> Publishing GitHub release..."
  if gh release view "$TAG" --repo Mirac61/ayaz >/dev/null 2>&1; then
    gh release upload "$TAG" dist/* --repo Mirac61/ayaz --clobber
  else
    gh release create "$TAG" dist/* --repo Mirac61/ayaz --title "$TAG" --generate-notes
  fi
  echo "==> Release $TAG published successfully!"
else
  echo "==> Skipping upload. Artifacts are ready in dist/."
fi
