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

# Destination guard, part 1 (VULN-1): libpq honours alternate
# destination parameters that bypass the authority host checked below,
# so refuse them outright instead of trying to validate a second,
# hidden destination. The authority (or keyword host=) is the only
# destination this gate accepts:
#   - ?host= / ?hostaddr= / ?service= in a URI query (percent-decoded
#     before matching, so ?%68ost= cannot slip past),
#   - hostaddr= / service= in a keyword connection string (libpq
#     keyword names are case-insensitive and allow whitespace around
#     '=', so HOSTADDR = ... is refused too),
#   - PGSERVICE in the environment (a service file can point anywhere),
#   - a non-local PGHOST / PGHOSTADDR in the environment (they take
#     effect whenever the connection string omits a host).
db_query=""
case "$DATABASE_URL" in
*://*\?*) db_query="${DATABASE_URL#*\?}" ;;
esac
if [ -n "$db_query" ]; then
  db_query_decoded="$(printf '%s' "$db_query" | sed 's/%\([0-9a-fA-F][0-9a-fA-F]\)/\\x\1/g')"
  db_query_decoded="$(printf '%b' "$db_query_decoded" | tr '[:upper:]' '[:lower:]')"
  case "&$db_query_decoded" in
  *"&host="* | *"&hostaddr="* | *"&service="*)
    echo "ci-db: refusing host/hostaddr/service in the DATABASE_URL query: the checked authority host must be the only destination" >&2
    exit 1
    ;;
  esac
fi
case "$DATABASE_URL" in
*://*) ;;
*)
  # Keyword form: match hostaddr/service the way libpq parses them —
  # any letter case, whitespace around '=' — or HOSTADDR = <addr>
  # would slip a second destination past this guard.
  if printf '%s' "$DATABASE_URL" |
    grep -qiE '(^|[[:space:]])(hostaddr|service)[[:space:]]*='; then
    echo "ci-db: refusing hostaddr=/service= in DATABASE_URL: the checked host must be the only destination" >&2
    exit 1
  fi
  ;;
esac
if [ -n "${PGSERVICE:-}" ]; then
  echo "ci-db: refusing PGSERVICE: a libpq service file can redirect this gate to an unchecked host; unset it" >&2
  exit 1
fi
for db_env_host in "${PGHOST:-}" "${PGHOSTADDR:-}"; do
  case "$(printf '%s' "$db_env_host" | tr '[:upper:]' '[:lower:]')" in
  "" | localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal | /*) ;;
  *)
    echo "ci-db: refusing non-local PGHOST/PGHOSTADDR '$db_env_host': unset it or point it at the throwaway local Postgres" >&2
    exit 1
    ;;
  esac
done

# Destination guard: this gate applies every migration, so a DATABASE_URL
# pointed at a Supabase project (the live one included) must never run.
# Supabase hosts are refused outright; any other non-local host needs the
# explicit CI_DB_ALLOW_NONLOCAL=1 override for a throwaway instance.
db_host=""
case "$DATABASE_URL" in
*://*)
  db_authority="${DATABASE_URL#*://}"
  db_authority="${db_authority%%/*}"
  db_authority="${db_authority%%\?*}"
  db_authority="${db_authority##*@}"
  case "$db_authority" in
  \[*\]*)
    db_host="${db_authority%%\]*}"
    db_host="${db_host#\[}"
    ;;
  *) db_host="${db_authority%%:*}" ;;
  esac
  ;;
*)
  # Keyword form: extract host= with the same normalization libpq
  # applies (any letter case, whitespace around '=', optional quoted
  # value), taking the last occurrence as libpq does, so HOST = <host>
  # is checked instead of reading as "no host".
  db_host="$(printf '%s' "$DATABASE_URL" | tr '[:upper:]' '[:lower:]' |
    sed -nE "s/.*(^|[[:space:]])host[[:space:]]*=[[:space:]]*'?([^[:space:]']*).*/\2/p")"
  ;;
esac
db_host="$(printf '%s' "$db_host" | tr '[:upper:]' '[:lower:]')"
case "$db_host" in
*,*)
  echo "ci-db: refusing multi-host DATABASE_URL '$db_host': exactly one checked destination is allowed" >&2
  exit 1
  ;;
esac
case "$db_host" in
supabase.co | *.supabase.co | pooler.supabase.com | *.pooler.supabase.com)
  echo "ci-db: refusing Supabase host '$db_host': this gate applies migrations and must only run on a throwaway Postgres, never a Supabase project" >&2
  exit 1
  ;;
"" | localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal | /* | %2f*) ;;
*)
  if [ "${CI_DB_ALLOW_NONLOCAL:-}" != "1" ]; then
    echo "ci-db: refusing non-local host '$db_host': point DATABASE_URL at a throwaway local Postgres, or set CI_DB_ALLOW_NONLOCAL=1 for a throwaway remote instance" >&2
    exit 1
  fi
  ;;
esac

command -v psql >/dev/null 2>&1 || {
  echo "ci-db: psql not found on PATH" >&2
  exit 1
}
cd "$(dirname "$0")/.." || exit 1

apply() {
  echo "applying $1"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$1" || exit 1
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
  output="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$suite" 2>&1)"
  echo "$output"
  markers="$(echo "$output" | grep -oE 'TESTS_PASSED [0-9]+' | wc -l | tr -d ' ')"
  count="$(echo "$output" | grep -oE 'TESTS_PASSED [0-9]+' | tail -n 1 | awk '{ print $2 }')"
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
