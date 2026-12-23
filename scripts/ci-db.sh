#!/usr/bin/env bash
# Applies the full database stack to a throwaway Postgres (CI service or a
# local container) and runs both SQL suites: tenant isolation and
# pre-live hardening (plan feature gate, my_org_ids, invitations,
# storage, rls_auto_enable). Each suite rolls back by raising
# TESTS_PASSED <n>, so success is that marker with the pinned count, not
# a zero exit code; a silently dropped assertion fails the run.
set -u
: "${DATABASE_URL:?DATABASE_URL is required}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/ci_bootstrap.sql \
  -f docs/sql/phase01_core.sql \
  -f docs/sql/phase01_grants.sql || exit 1
for migration in supabase/migrations/*.sql; do
  echo "applying $migration"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$migration" || exit 1
done
run_suite() {
  suite="$1"
  expected="$2"
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$suite" 2>&1)"
  echo "$output"
  echo "$output" | grep -q "TESTS_PASSED $expected " || {
    echo "ci-db: $suite did not report TESTS_PASSED $expected" >&2
    exit 1
  }
}
run_suite supabase/tests/tenant_isolation.sql 154
run_suite supabase/tests/pre_live_hardening.sql 60
echo "ci-db: all suites passed"
