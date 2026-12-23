#!/usr/bin/env bash
# Full rollback rehearsal on a THROWAWAY database (never production):
# apply baseline + migrations 06..11, run both suites, roll back in strict
# reverse order (11 -> pre-live hardening -> 10 -> 09 -> 08 -> 07 -> 06),
# re-apply 06..11, and run both suites again. Any missing OK marker fails.
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway database only)}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -f supabase/tests/ci_bootstrap.sql || exit 1
if [ ! -f supabase/migrations/20261223233700_phase01_core.sql ]; then
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -f docs/sql/phase01_core.sql -f docs/sql/phase01_grants.sql || exit 1
fi
apply_migrations() {
  local migration
  for migration in supabase/migrations/*.sql; do
    case "$migration" in *phase01*) continue ;; esac
    echo "applying $migration"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$migration" || exit 1
  done
}
run_suites() {
  local output
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/tenant_isolation.sql 2>&1)"
  echo "$output" | grep -q "TESTS_PASSED 167 " || { echo "$output"; echo "FAIL tenant_isolation"; exit 1; }
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/pre_live_hardening.sql 2>&1)"
  echo "$output" | grep -q "TESTS_PASSED 40 " || { echo "$output"; echo "FAIL pre_live_hardening"; exit 1; }
}
rollback_one() {
  local confirm="$1" file="$2" marker="$3"
  local output
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
    -c "set madrasti.rollback_confirm = '$confirm'" \
    -c "set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA'" \
    -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES'" \
    -f "$file" 2>&1)" || { echo "$output"; echo "FAIL rollback $file"; exit 1; }
  echo "$output" | grep -q "$marker" || { echo "$output"; echo "FAIL marker $marker"; exit 1; }
  echo "rolled back: $file ($marker)"
}
apply_migrations
run_suites
rollback_one phase11 supabase/rollback/11_phase11_fees_rollback.sql ROLLBACK_PHASE11_OK
# hardening rollback needs its own security-regression phrase
output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -c "set madrasti.rollback_confirm = 'prelive_hardening'" \
  -c "set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS'" \
  -f supabase/rollback/10b_pre_live_hardening_rollback.sql 2>&1)" \
  || { echo "$output"; echo "FAIL rollback hardening"; exit 1; }
echo "$output" | grep -q ROLLBACK_PRELIVE_HARDENING_OK || { echo "$output"; exit 1; }
echo "rolled back: hardening (ROLLBACK_PRELIVE_HARDENING_OK)"
rollback_one phase10 supabase/rollback/10_phase10_timetable_rollback.sql ROLLBACK_PHASE10_OK
rollback_one phase09 supabase/rollback/09_phase09_grades_rollback.sql ROLLBACK_PHASE09_OK
rollback_one phase08 supabase/rollback/08_phase08_attendance_rollback.sql ROLLBACK_PHASE08_OK
rollback_one phase07 supabase/rollback/07_phase07_school_core_rollback.sql ROLLBACK_PHASE07_OK
rollback_one phase06 supabase/rollback/06_phase06_db_security_rollback.sql ROLLBACK_PHASE06_OK
apply_migrations
run_suites
echo "ROLLBACK_REHEARSAL_OK"
