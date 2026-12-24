#!/usr/bin/env bash
# Shared destination guard for the destructive database gates
# (scripts/ci-db.sh, scripts/ci-rollback.sh). Source it after setting:
#   DATABASE_URL              the connection string to validate
#   DB_GUARD_PREFIX           message prefix, e.g. ci-db
#   DB_GUARD_ALLOW_NONLOCAL   1 lets CI_DB_ALLOW_NONLOCAL=1 override a
#                             non-local host (ci-db only); 0 refuses
#                             every non-local host outright, because a
#                             rollback rehearsal must never be pointed
#                             at a remote database by an env accident.
# Exits the calling script on any refusal; returns silently when the
# single checked destination is a throwaway local Postgres.
db_guard_prefix="${DB_GUARD_PREFIX:-db-guard}"
db_guard_allow_nonlocal="${DB_GUARD_ALLOW_NONLOCAL:-0}"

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
    echo "$db_guard_prefix: refusing host/hostaddr/service in the DATABASE_URL query: the checked authority host must be the only destination" >&2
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
    echo "$db_guard_prefix: refusing hostaddr=/service= in DATABASE_URL: the checked host must be the only destination" >&2
    exit 1
  fi
  ;;
esac
if [ -n "${PGSERVICE:-}" ]; then
  echo "$db_guard_prefix: refusing PGSERVICE: a libpq service file can redirect this gate to an unchecked host; unset it" >&2
  exit 1
fi
for db_env_host in "${PGHOST:-}" "${PGHOSTADDR:-}"; do
  case "$(printf '%s' "$db_env_host" | tr '[:upper:]' '[:lower:]')" in
  "" | localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal | /*) ;;
  *)
    echo "$db_guard_prefix: refusing non-local PGHOST/PGHOSTADDR '$db_env_host': unset it or point it at the throwaway local Postgres" >&2
    exit 1
    ;;
  esac
done

# Destination guard, part 2: these gates apply migrations and roll
# them back, so a DATABASE_URL pointed at a Supabase project (the
# live one included) must never run.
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
  echo "$db_guard_prefix: refusing multi-host DATABASE_URL '$db_host': exactly one checked destination is allowed" >&2
  exit 1
  ;;
esac
case "$db_host" in
supabase.co | *.supabase.co | pooler.supabase.com | *.pooler.supabase.com)
  echo "$db_guard_prefix: refusing Supabase host '$db_host': this gate is destructive and must only run on a throwaway Postgres, never a Supabase project" >&2
  exit 1
  ;;
"" | localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal | /* | %2f*) ;;
*)
  if [ "$db_guard_allow_nonlocal" != "1" ] || [ "${CI_DB_ALLOW_NONLOCAL:-}" != "1" ]; then
    if [ "$db_guard_allow_nonlocal" = "1" ]; then
      echo "$db_guard_prefix: refusing non-local host '$db_host': point DATABASE_URL at a throwaway local Postgres, or set CI_DB_ALLOW_NONLOCAL=1 for a throwaway remote instance" >&2
    else
      echo "$db_guard_prefix: refusing non-local host '$db_host': this gate is destructive and only runs on a throwaway local Postgres; no nonlocal override exists" >&2
    fi
    exit 1
  fi
  ;;
esac

