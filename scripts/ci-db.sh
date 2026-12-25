#!/usr/bin/env bash
# Unified database gate: applies the full stack to a throwaway Postgres
# (CI service or a local container) and runs every SQL test suite in
# supabase/tests/ (except the ci_bootstrap stand-ins) in filename order.
#
# Apply order mirrors a fresh Supabase project:
#   1. supabase/tests/ci_bootstrap.sql (auth/storage stand-ins)
#   2. phase-01 baseline: from supabase/migrations/ when the baseline
#      migrations have landed there, otherwise the frozen docs/sql pair.
#      The frozen copies are an archive and are never applied once the
#      baseline lives in migrations/.
#   3. every remaining supabase/migrations/*.sql in filename order
#   4. every supabase/tests/*.sql suite except ci_bootstrap.sql
#   5. scripts/concurrency-harness.sh: two real psql sessions racing
#      the announcement cap, attendance double-open and payment
#      idempotency paths with forced overlap (SUPA-G5-03)
#
# Each suite rolls back by raising `TESTS_PASSED <n>`, so success is
# exactly one such marker carrying the exact count pinned in
# supabase/tests/expected-counts.txt (check-sql-source.mjs proves the
# same single-marker rule statically; this gate proves it on output).
# A suite without a pinned count, a missing marker, or a count drift fails
# the gate: adding assertions means updating the pin in the same change,
# which is what makes a silently dropped assertion impossible.
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway Postgres only)}"

# Destination guard (shared with ci-rollback.sh): refuses Supabase and
# non-local hosts and every libpq alternate-destination parameter, so
# this gate can only ever apply migrations to a throwaway Postgres.
DB_GUARD_PREFIX="ci-db"
DB_GUARD_ALLOW_NONLOCAL=1
. "$(dirname "$0")/db-guard.sh"
# WARNING/NOTICE classifier: zero warnings, and the single classified
# NOTICE of the published 150000 migration (see that file).
. "$(dirname "$0")/db-notice-classifier.sh"

command -v psql >/dev/null 2>&1 || {
  echo "ci-db: psql not found on PATH" >&2
  exit 1
}
cd "$(dirname "$0")/.." || exit 1

apply() {
  echo "applying $1"
  local out
  out="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$1" 2>&1)" || {
    echo "$out" >&2
    echo "ci-db: FAIL applying $1" >&2
    exit 1
  }
  echo "$out"
  if ! check_no_warning_notice "$1" "$out"; then
    echo "ci-db: FAIL applying $1 emitted an unclassified WARNING/NOTICE" >&2
    exit 1
  fi
}

apply supabase/tests/ci_bootstrap.sql
if ls supabase/migrations/*_phase01_core.sql >/dev/null 2>&1; then
  echo "phase-01 baseline: from supabase/migrations/"
else
  echo "phase-01 baseline: frozen docs/sql pair (baseline migration not landed yet)"
  apply docs/sql/phase01_core.sql
  apply docs/sql/phase01_grants.sql
fi
for migration in supabase/migrations/*.sql; do
  apply "$migration"
done

fail=0
for suite in supabase/tests/*.sql; do
  name="$(basename "$suite" .sql)"
  [ "$name" = "ci_bootstrap" ] && continue
  expected="$(awk -v n="$name" '$1 == n { print $2 }' supabase/tests/expected-counts.txt)"
  if [ -z "$expected" ]; then
    echo "ci-db: no pinned count for suite '$name' in supabase/tests/expected-counts.txt" >&2
    fail=1
    continue
  fi
  echo "running suite $suite (pinned TESTS_PASSED $expected)"
  output="$(psql --dbname="$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$suite" 2>&1)"
  echo "$output"
  markers="$(echo "$output" | grep -oE 'TESTS_PASSED [0-9]+' | wc -l | tr -d ' ')"
  count="$(echo "$output" | grep -oE 'TESTS_PASSED [0-9]+' | tail -n 1 | awk '{ print $2 }')"
  if ! check_no_warning_notice "" "$output"; then
    echo "ci-db: suite '$name' emitted an unclassified WARNING/NOTICE" >&2
    fail=1
  fi
  if [ "$markers" != "1" ]; then
    echo "ci-db: suite '$name' reported $markers TESTS_PASSED markers, exactly one required" >&2
    fail=1
  elif [ "$count" != "$expected" ]; then
    echo "ci-db: suite '$name' reported TESTS_PASSED ${count:-<none>}, pinned $expected" >&2
    fail=1
  fi
done
[ "$fail" -eq 0 ] || exit 1
echo "ci-db: all suites passed with pinned counts"
bash scripts/concurrency-harness.sh || {
  echo "ci-db: concurrency harness failed" >&2
  exit 1
}
