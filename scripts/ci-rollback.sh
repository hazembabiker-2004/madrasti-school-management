#!/usr/bin/env bash
# Automated clone rehearsal for the rollback/compensation scripts
# (supabase/rollback/): applies the full stack baseline -> 11 to a
# throwaway Postgres, runs the tenant-isolation suite, exercises the
# rollback guards (confirm flag, out-of-order, security-regression flag),
# rolls back in strict reverse order (11, hardening 043000, 10..06),
# verifies the phase-01 baseline state, re-applies 06..11 and runs the
# isolation suite again. Never point this at a real Supabase project:
# ci_bootstrap.sql creates stand-in auth/storage schemas.
#
# Required: DATABASE_URL (throwaway database), psql on PATH.
# Optional: EXPECTED_TESTS (pinned isolation count, default 154),
#           BOOTSTRAP_FILE (default supabase/tests/ci_bootstrap.sql).
# Success marker: ROLLBACK_CLONE_TEST_PASSED. Any ERROR/WARNING fails.
set -u
: "${DATABASE_URL:?DATABASE_URL is required (throwaway clone only)}"
EXPECTED_TESTS="${EXPECTED_TESTS:-154}"
BOOTSTRAP_FILE="${BOOTSTRAP_FILE:-supabase/tests/ci_bootstrap.sql}"
FAILURES=0

run_sql() { # run_sql <label> <psql-args...>
  local label="$1"; shift
  local out rc
  out="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@" 2>&1)"; rc=$?
  echo "$out"
  if [ "$rc" -ne 0 ]; then echo "FAIL: $label (exit $rc)"; FAILURES=$((FAILURES + 1)); fi
  if echo "$out" | grep -q ": WARNING:"; then echo "FAIL: $label emitted a WARNING"; FAILURES=$((FAILURES + 1)); fi
  LAST_OUT="$out"
}

expect_fail() { # expect_fail <label> <marker> <psql-args...>
  local label="$1" marker="$2"; shift 2
  local out rc
  out="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@" 2>&1)"; rc=$?
  echo "$out"
  if [ "$rc" -eq 0 ] || ! echo "$out" | grep -q "$marker"; then
    echo "FAIL: $label (expected refusal $marker, exit $rc)"; FAILURES=$((FAILURES + 1))
  else
    echo "OK: $label refused with $marker"
  fi
}

scalar() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -t -A -c "$1" 2>&1; }

assert_eq() { # assert_eq <label> <actual> <expected>
  if [ "$2" != "$3" ]; then echo "FAIL: $1 = '$2' (expected '$3')"; FAILURES=$((FAILURES + 1));
  else echo "OK: $1 = $3"; fi
}

apply_migration() { # apply_migration <file>
  local file="$1" version
  version="$(basename "$file" | cut -d_ -f1)"
  echo "applying $file"
  run_sql "apply $file" -f "$file"
  run_sql "record $version" -c \
    "insert into supabase_migrations.schema_migrations (version) values ('$version') on conflict do nothing"
}

rollback_step() { # rollback_step <label> <version> <marker> <confirm> [extra-set]
  local label="$1" version="$2" marker="$3" confirm="$4" extra="${5:-}"
  echo "rolling back $label"
  if [ -n "$extra" ]; then
    run_sql "rollback $label" \
      -c "set madrasti.rollback_confirm = '$confirm'" \
      -c "set madrasti.rollback_allow_security_regression = '$extra'" \
      -f "supabase/rollback/$label"
  else
    run_sql "rollback $label" \
      -c "set madrasti.rollback_confirm = '$confirm'" \
      -f "supabase/rollback/$label"
  fi
  echo "$LAST_OUT" | grep -q "$marker" || { echo "FAIL: rollback $label missing $marker"; FAILURES=$((FAILURES + 1)); }
  # Simulate `supabase migration repair --status reverted <version>`.
  run_sql "mark $version reverted" -c \
    "delete from supabase_migrations.schema_migrations where version = '$version'"
  assert_eq "plan-features gate after $label" \
    "$(scalar "select pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure) like '%p.features ? f.key%'")" "t"
}

isolation() { # isolation <label>
  local out
  out="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/tenant_isolation.sql 2>&1)"
  echo "$out"
  if ! echo "$out" | grep -q "TESTS_PASSED $EXPECTED_TESTS "; then
    echo "FAIL: isolation ($1) did not report TESTS_PASSED $EXPECTED_TESTS"
    FAILURES=$((FAILURES + 1))
  else
    echo "OK: isolation ($1) TESTS_PASSED $EXPECTED_TESTS"
  fi
}

echo "== bootstrap (clone only)"
run_sql "bootstrap" -f "$BOOTSTRAP_FILE"
run_sql "migration history table" -c \
  "create schema if not exists supabase_migrations;
   create table if not exists supabase_migrations.schema_migrations (version text primary key)"

echo "== apply baseline -> 11"
for migration in supabase/migrations/*.sql; do apply_migration "$migration"; done
assert_eq "public tables after phase 11" \
  "$(scalar "select count(*) from pg_tables where schemaname = 'public'")" "57"
assert_eq "anon table grants" \
  "$(scalar "select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'")" "0"
assert_eq "plan-features gate after phase 11" \
  "$(scalar "select pg_get_functiondef('public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer)'::regprocedure) like '%p.features ? f.key%'")" "t"
isolation "after apply"

echo "== rollback guards"
expect_fail "phase11 without confirm flag" "ROLLBACK_NOT_CONFIRMED" \
  -f supabase/rollback/11_phase11_fees_rollback.sql
expect_fail "phase10 out of order" "ROLLBACK_OUT_OF_ORDER" \
  -c "set madrasti.rollback_confirm = 'phase10'" \
  -f supabase/rollback/10_phase10_timetable_rollback.sql
expect_fail "hardening without security flag" "ROLLBACK_REFUSED_SECURITY_REGRESSION" \
  -c "set madrasti.rollback_confirm = 'hardening043000'" \
  -f supabase/rollback/043000_pre_live_hardening_rollback.sql

echo "== reverse rollback 11 -> hardening -> 10..06"
rollback_step "11_phase11_fees_rollback.sql" "20261224050000" "ROLLBACK_PHASE11_OK" "phase11"
rollback_step "043000_pre_live_hardening_rollback.sql" "20261224043000" \
  "ROLLBACK_HARDENING043000_OK" "hardening043000" \
  "I_UNDERSTAND_THIS_REOPENS_HARDENING_FINDINGS"
rollback_step "10_phase10_timetable_rollback.sql" "20261224040000" "ROLLBACK_PHASE10_OK" "phase10"
rollback_step "09_phase09_grades_rollback.sql" "20261224030000" "ROLLBACK_PHASE09_OK" "phase09"
rollback_step "08_phase08_attendance_rollback.sql" "20261224020000" "ROLLBACK_PHASE08_OK" "phase08"
rollback_step "07_phase07_school_core_rollback.sql" "20261224010000" "ROLLBACK_PHASE07_OK" "phase07"
rollback_step "06_phase06_db_security_rollback.sql" "20261223233800" "ROLLBACK_PHASE06_OK" "phase06" \
  "I_UNDERSTAND_THIS_REOPENS_PHASE06_VULNERABILITIES"

echo "== baseline state after full rollback"
assert_eq "public tables at baseline" \
  "$(scalar "select count(*) from pg_tables where schemaname = 'public'")" "30"
assert_eq "caller_email_confirmed absent" \
  "$(scalar "select to_regprocedure('public.caller_email_confirmed()') is null")" "t"
assert_eq "org-assets bucket absent" \
  "$(scalar "select count(*) from storage.buckets where id = 'org-assets'")" "0"
assert_eq "finance permissions absent" \
  "$(scalar "select count(*) from public.permissions where module = 'finance'")" "0"

echo "== re-apply 06 -> 11"
for migration in supabase/migrations/*.sql; do
  case "$migration" in
    *20261223233700*|*20261223233701*) echo "skipping baseline $migration (already applied)" ;;
    *) apply_migration "$migration" ;;
  esac
done
assert_eq "public tables after re-apply" \
  "$(scalar "select count(*) from pg_tables where schemaname = 'public'")" "57"
assert_eq "anon table grants after re-apply" \
  "$(scalar "select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'")" "0"
isolation "after re-apply"

if [ "$FAILURES" -ne 0 ]; then
  echo "ROLLBACK_CLONE_TEST_FAILED failures=$FAILURES"
  exit 1
fi
echo "ROLLBACK_CLONE_TEST_PASSED"
