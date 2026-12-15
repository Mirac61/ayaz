#!/usr/bin/env bash
# Tests for the bundle budget (scripts/bundle-size.sh).
# Run: bash scripts/bundle-size-test.sh
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/bundle-size.sh"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ayaz-bundle-test.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

CHECKS=0
FAILED=0

pass() {
  CHECKS=$((CHECKS + 1))
  echo "ok - $1"
}

fail() {
  CHECKS=$((CHECKS + 1))
  FAILED=$((FAILED + 1))
  echo "not ok - $1"
}

# run <args...> -> sets OUT and STATUS
run() {
  OUT=$(sh "$SCRIPT" "$@" 2>&1)
  STATUS=$?
}

# 1. A missing build output is an error, not a silent pass.
run "$TMP_DIR/nothing"
if [ "$STATUS" -eq 2 ] && [[ "$OUT" == *"no build output"* ]]; then
  pass "a missing dist is an error"
else
  fail "a missing dist is an error (exit $STATUS: $OUT)"
fi

# 2. A dist without a start chunk is an error too.
mkdir -p "$TMP_DIR/empty"
run "$TMP_DIR/empty"
if [ "$STATUS" -eq 2 ] && [[ "$OUT" == *"no index-*.js"* ]]; then
  pass "a dist without a start chunk is an error"
else
  fail "a dist without a start chunk is an error (exit $STATUS: $OUT)"
fi

# 3. The chunk with the largest gzip size is measured, other chunks are ignored.
# index-aaaaaaaa.js is bigger raw and does not compress; index-bbbbbbbb.js is smaller raw
# but does not compress at all, so it wins on gzip size; elk-cccccccc.js is no start chunk.
DIST="$TMP_DIR/dist"
mkdir -p "$DIST"
head -c 40000 /dev/zero > "$DIST/index-aaaaaaaa.js"
head -c 10000 /dev/urandom > "$DIST/index-bbbbbbbb.js"
head -c 90000 /dev/urandom > "$DIST/elk-cccccccc.js"
run "$DIST"
if [ "$STATUS" -eq 0 ] && [[ "$OUT" == *"index-bbbbbbbb.js"* ]] && [[ "$OUT" != *"index-aaaaaaaa.js"* ]] && [[ "$OUT" != *"elk-cccccccc.js"* ]]; then
  pass "the chunk with the largest gzip size is measured, the rest is ignored"
else
  fail "the chunk with the largest gzip size is measured, the rest is ignored (exit $STATUS: $OUT)"
fi

# 4. A chunk under the budget passes.
run "$DIST"
if [ "$STATUS" -eq 0 ] && [[ "$OUT" != *"over the budget"* ]]; then
  pass "a chunk under the budget passes"
else
  fail "a chunk under the budget passes (exit $STATUS: $OUT)"
fi

# 5. A chunk over the budget only warns by default, and fails with --strict.
head -c 800000 /dev/urandom > "$DIST/index-dddddddd.js"
run "$DIST"
if [ "$STATUS" -eq 0 ] && [[ "$OUT" == *"over the budget"* ]]; then
  pass "an over-budget chunk warns but does not fail"
else
  fail "an over-budget chunk warns but does not fail (exit $STATUS: $OUT)"
fi

run --strict "$DIST"
if [ "$STATUS" -eq 1 ] && [[ "$OUT" == *"over the budget"* ]]; then
  pass "an over-budget chunk fails with --strict"
else
  fail "an over-budget chunk fails with --strict (exit $STATUS: $OUT)"
fi

# 6. The budget is stated in exactly one place: the script. The number may not
# appear anywhere else, so it cannot drift away from the script's own constant.
# The value is read from the script, so the check follows it when it changes.
BUDGET=$(grep -oE 'BUDGET_BYTES=[0-9]+' "$SCRIPT" | cut -d= -f2)
COUNT=$(grep -rE "\b${BUDGET}\b" "$REPO_ROOT/docs" "$REPO_ROOT/.github" "$REPO_ROOT/Taskfile.yml" "$REPO_ROOT/README.md" 2>/dev/null | wc -l)
SCRIPT_COUNT=$(grep -cE "\b${BUDGET}\b" "$SCRIPT")
if [ "$COUNT" -eq 0 ] && [ "$SCRIPT_COUNT" -ge 1 ]; then
  pass "the budget is stated in exactly one place"
else
  fail "the budget is stated in exactly one place (found $COUNT outside the script, $SCRIPT_COUNT in it)"
fi

# 7. The CI job calls the script after the build.
if grep -q 'bundle-size.sh' "$REPO_ROOT/.github/workflows/ci.yml"; then
  pass "CI runs the bundle budget"
else
  fail "CI runs the bundle budget"
fi

echo
if [ "$FAILED" -ne 0 ]; then
  echo "$FAILED of $CHECKS checks failed."
  exit 1
fi
echo "All $CHECKS checks passed."
