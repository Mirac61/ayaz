#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
(cd go && go build ./... && go test ./...)
(cd rust && cargo test --quiet)
echo "ok"
