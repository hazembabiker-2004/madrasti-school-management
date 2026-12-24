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
#
# Strict allowlist, not a libpq re-implementation: re-parsing libpq's
# full grammar with shell patterns is how quoted/glued keyword values,
# "://" inside a keyword value, multi-host authorities hiding behind a
# port, and trailing-dot/%2e Supabase hosts slipped past the previous
# guard. So this guard accepts exactly three shapes and refuses every
# other shape outright, even one libpq might parse unambiguously:
#   1. postgres:// or postgresql:// URI (lowercase scheme, no spaces,
#      quotes, backslashes, fragments, or semicolons; percent-encode
#      special characters in credentials), with a single authority
#      host and only allowlisted query parameters — never
#      host/hostaddr/service, which would be a second destination.
#   2. Keyword form: whitespace-separated key=value tokens with
#      allowlisted keys and plain unquoted values. Quoted, escaped, or
#      glued values (password='x'host=..., password=x\ host=...) are
#      refused rather than interpreted; hostaddr=/service= are refused
#      in any letter case with any spacing around '='.
#   3. A bare database name (host then comes from the checked
#      PGHOST/PGHOSTADDR environment or the local default socket).
# A value starting with '-' is refused before anything else: passed to
# psql it would be read as an option (--host=..., -h...), not a
# destination. Callers additionally pass the destination as
# psql --dbname="$DATABASE_URL" so it can never be read as an option.
# Supabase hosts are refused outright — after lowercasing, decoding
# %2e, and stripping a trailing dot, so db.<ref>.supabase.co. and
# db.<ref>.supabase.co%2e cannot ride the ci-db nonlocal override —
# and any other non-local host needs that explicit override.
db_guard_prefix="${DB_GUARD_PREFIX:-db-guard}"
db_guard_allow_nonlocal="${DB_GUARD_ALLOW_NONLOCAL:-0}"

db_guard_refuse() {
  echo "$db_guard_prefix: refusing $1" >&2
  exit 1
}

db_guard_shape() {
  db_guard_refuse "unrecognized DATABASE_URL shape ($1): use a postgres:// URI, plain key=value pairs, or a bare database name for the throwaway Postgres"
}

# Query/keyword parameter allowlist: connection tuning only. Anything
# that can name a destination or a file (host, hostaddr, service,
# passfile, sslpassword, ...) is absent and therefore refused, and so
# is options (arbitrary session GUCs are outside the one-checked-
# destination contract, I-01); the checked authority/keyword host is
# the only destination.
db_guard_param_allowed() {
  case "$1" in
  application_name | connect_timeout | dbname | fallback_application_name | \
    keepalives | keepalives_count | keepalives_idle | keepalives_interval | \
    load_balance_mode | password | port | sslcert | sslcompression | \
    sslkey | sslmode | sslrootcert | target_session_attrs | user)
    return 0
    ;;
  *) return 1 ;;
  esac
}

# Character allowlists as regexes (kept in variables: several contain
# shell metacharacters that cannot appear bare in a case pattern).
db_re_socket='^/[a-z0-9._/-]+$'
db_re_userinfo='^[A-Za-z0-9._~!$&()*+,=:%-]+$'
db_re_host='^[A-Za-z0-9._%-]*$'
db_re_keyword_host='^[A-Za-z0-9._%/-]+$'
db_re_value='^[A-Za-z0-9._~!$&()*+,=:%/@-]+$'
db_re_name='^[A-Za-z0-9._~-]+$'
db_re_dbname='^/[A-Za-z0-9._~%-]*$'

db_guard_check_port() {
  case "$1" in
  "" | *[!0-9]*) db_guard_shape "port '$1' is not a plain number" ;;
  esac
  if [ "${#1}" -gt 5 ] || [ "$((10#$1))" -lt 1 ] || [ "$((10#$1))" -gt 65535 ]; then
    db_guard_shape "port '$1' is out of range"
  fi
}

db_url="${DATABASE_URL:-}"
[ -n "$db_url" ] || db_guard_refuse "empty DATABASE_URL: point it at the throwaway local Postgres"
case "$db_url" in
-*) db_guard_refuse "DATABASE_URL starting with '-': psql would read it as an option, not a destination" ;;
esac
# No control characters (a newline/tab inside a URI or a glued token is
# never a shape this gate accepts; keyword separators are space/tab).
case "$db_url" in
*[[:cntrl:]]*)
  db_tab="$(printf '\t')"
  db_no_tab="${db_url//$db_tab/ }"
  case "$db_no_tab" in
  *[[:cntrl:]]*) db_guard_shape "control characters" ;;
  esac
  ;;
esac

# Environment destinations: PGSERVICE can point anywhere via a service
# file; PGHOST/PGHOSTADDR take effect whenever the connection string
# omits a host, and libpq treats each as a comma-separated host list,
# so a socket-path first entry must not hide a remote second entry.
if [ -n "${PGSERVICE:-}" ]; then
  db_guard_refuse "PGSERVICE: a libpq service file can redirect this gate to an unchecked host; unset it"
fi
# PGOPTIONS sets arbitrary session GUCs and PGDATABASE can name a
# database the checked connection string never mentioned (I-01);
# both are outside the one-checked-destination contract.
if [ -n "${PGOPTIONS:-}" ]; then
  db_guard_refuse "PGOPTIONS: session GUCs from the environment are not checked; unset it"
fi
if [ -n "${PGDATABASE:-}" ]; then
  db_guard_refuse "PGDATABASE: name the database in DATABASE_URL itself; unset it"
fi
for db_env_host in "${PGHOST:-}" "${PGHOSTADDR:-}"; do
  [ -n "$db_env_host" ] || continue
  case "$db_env_host" in
  *,*)
    db_guard_refuse "multi-host PGHOST/PGHOSTADDR '$db_env_host': exactly one checked destination is allowed"
    ;;
  esac
  db_env_norm="${db_env_host,,}"
  db_env_norm="${db_env_norm//%2e/.}"
  case "$db_env_norm" in
  localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal) ;;
  /*)
    if [[ ! "$db_env_norm" =~ $db_re_socket ]]; then
      db_guard_refuse "non-local PGHOST/PGHOSTADDR '$db_env_host': unset it or point it at the throwaway local Postgres"
    fi
    ;;
  *)
    db_guard_refuse "non-local PGHOST/PGHOSTADDR '$db_env_host': unset it or point it at the throwaway local Postgres"
    ;;
  esac
done

db_host=""
case "$db_url" in
postgres://* | postgresql://*)
  # --- Shape 1: URI ---------------------------------------------------
  case "$db_url" in
  *[[:space:]\'\"\\#\;\<\>\`\^\{\|\}]*)
    db_guard_shape "spaces, quotes, backslashes, fragments, or semicolons in a URI; percent-encode credentials"
    ;;
  esac
  # Every '%' must be a valid percent-encoding.
  db_pct_rest="$db_url"
  while case "$db_pct_rest" in *%*) true ;; *) false ;; esac; do
    db_pct_tail="${db_pct_rest#*%}"
    case "${db_pct_tail:0:2}" in
    [0-9a-fA-F][0-9a-fA-F]) db_pct_rest="${db_pct_tail:2}" ;;
    *) db_guard_shape "invalid percent-encoding" ;;
    esac
  done
  db_rest="${db_url#*://}"
  db_authority="${db_rest%%[/?]*}"
  db_remainder="${db_rest#"$db_authority"}"
  # An empty authority (postgres:///app) names no host: the checked
  # PGHOST/PGHOSTADDR or the local default socket is the destination.
  # Userinfo: at most one literal '@' (encode '@' in credentials as %40).
  db_hostspec="$db_authority"
  case "$db_authority" in
  *@*@*) db_guard_shape "more than one '@' in the authority" ;;
  *@*)
    db_userinfo="${db_authority%%@*}"
    db_hostspec="${db_authority#*@}"
    if [[ ! "$db_userinfo" =~ $db_re_userinfo ]]; then
      db_guard_shape "userinfo outside the allowlist; percent-encode credentials"
    fi
    ;;
  esac
  # Multi-host check on the whole hostspec, before any port is cut:
  # localhost:5432,evil.invalid:5432 is two destinations, and so is an
  # encoded comma.
  case "${db_hostspec,,}" in
  *,* | *%2c*)
    db_guard_refuse "multi-host DATABASE_URL '$db_hostspec': exactly one checked destination is allowed"
    ;;
  esac
  case "$db_hostspec" in
  \[*\]*)
    db_bracket_re='^\[([0-9A-Fa-f:.]+)\](:([0-9]+))?$'
    if [[ "$db_hostspec" =~ $db_bracket_re ]]; then
      db_host="${BASH_REMATCH[1]}"
      [ -z "${BASH_REMATCH[3]:-}" ] || db_guard_check_port "${BASH_REMATCH[3]}"
    else
      db_guard_shape "malformed bracketed host"
    fi
    ;;
  *\[* | *\]*)
    db_guard_shape "malformed bracketed host"
    ;;
  *)
    case "$db_hostspec" in
    *:*:*) db_guard_shape "more than one ':' in the authority host (bracket IPv6 literals)" ;;
    *:*)
      db_host="${db_hostspec%%:*}"
      db_guard_check_port "${db_hostspec#*:}"
      ;;
    *) db_host="$db_hostspec" ;;
    esac
    if [[ ! "$db_host" =~ $db_re_host ]]; then
      db_guard_shape "host outside the allowlist"
    fi
    # Percent in a host is only a socket-directory %2f prefix or a %2e
    # dot; anything else (%73upabase.co, %40, ...) is refused rather
    # than decoded into a destination this guard did not check.
    db_host_lower="${db_host,,}"
    db_host_pct="${db_host_lower//%2f/}"
    db_host_pct="${db_host_pct//%2e/}"
    case "$db_host_pct" in
    *%*) db_guard_shape "percent-encoding in the host other than %2f/%2e" ;;
    esac
    case "$db_host_lower" in
    *%2f*)
      case "$db_host_lower" in
      %2f*) ;;
      *) db_guard_shape "%2f socket path not at the start of the host" ;;
      esac
      ;;
    esac
    db_host="${db_host_lower//%2f//}"
    db_host="${db_host//%2e/.}"
    ;;
  esac
  # Path is one optional database name; query parameters are allowlisted
  # and can never restate the destination.
  db_path=""
  db_query=""
  case "$db_remainder" in
  "") ;;
  /*)
    db_path="${db_remainder%%\?*}"
    case "$db_remainder" in
    *\?*) db_query="${db_remainder#*\?}" ;;
    esac
    ;;
  \?*) db_query="${db_remainder#\?}" ;;
  *) db_guard_shape "unexpected text after the authority" ;;
  esac
  case "$db_path" in
  "" | /) ;;
  /*/*) db_guard_shape "database name containing '/'" ;;
  *)
    if [[ ! "$db_path" =~ $db_re_dbname ]]; then
      db_guard_shape "database name outside the allowlist"
    fi
    ;;
  esac
  if [ -n "$db_query" ]; then
    db_seen_params=" "
    db_query_rest="$db_query"
    while [ -n "$db_query_rest" ]; do
      case "$db_query_rest" in
      *\&*)
        db_param="${db_query_rest%%\&*}"
        db_query_rest="${db_query_rest#*\&}"
        ;;
      *)
        db_param="$db_query_rest"
        db_query_rest=""
        ;;
      esac
      case "$db_param" in
      *=*)
        db_param_key="${db_param%%=*}"
        db_param_value="${db_param#*=}"
        ;;
      *) db_guard_shape "query parameter without '='" ;;
      esac
      # Decode percent-encoding in the key before matching, so
      # ?%68ost= cannot slip a second destination past this guard.
      db_key_decoded="$(printf '%s' "$db_param_key" |
        sed 's/%\([0-9a-fA-F][0-9a-fA-F]\)/\\x\1/g')"
      db_key_decoded="$(printf '%b' "$db_key_decoded")"
      db_key_lower="${db_key_decoded,,}"
      case "$db_key_lower" in
      host | hostaddr | service)
        db_guard_refuse "host/hostaddr/service in the DATABASE_URL query: the checked authority host must be the only destination"
        ;;
      esac
      db_guard_param_allowed "$db_key_lower" ||
        db_guard_shape "query parameter '$db_param_key' is not allowlisted"
      case "$db_seen_params" in
      *" $db_key_lower "*) db_guard_shape "duplicate query parameter '$db_key_lower'" ;;
      esac
      db_seen_params="$db_seen_params$db_key_lower "
      if [[ ! "$db_param_value" =~ $db_re_value ]]; then
        db_guard_shape "query value outside the allowlist"
      fi
      if [ "$db_key_lower" = "port" ]; then
        db_guard_check_port "$db_param_value"
      fi
    done
  fi
  ;;
*://*)
  # "://" anywhere but a leading postgres(ql):// scheme: libpq would
  # parse password=://localhost/ host=evil.invalid as keywords, so a
  # guard that classified by mere containment checked the wrong host.
  db_guard_shape "'://' outside a leading postgres:// scheme"
  ;;
*=*)
  # --- Shape 2: keyword form ------------------------------------------
  case "$db_url" in
  *[\'\"\\]*)
    db_guard_shape "quoted or escaped keyword values; use plain unquoted values"
    ;;
  esac
  db_seen_params=" "
  db_rest="$db_url"
  db_token_re='^([A-Za-z_][A-Za-z0-9_]*)[[:blank:]]*=[[:blank:]]*([^[:blank:]]+)'
  while [ -n "$db_rest" ]; do
    # Skip separators; anything that is not a plain key=value token at
    # this position (glued text, a bare word among pairs, an empty
    # value) refuses the whole string.
    db_rest="${db_rest#"${db_rest%%[![:blank:]]*}"}"
    [ -n "$db_rest" ] || break
    if [[ "$db_rest" =~ $db_token_re ]]; then
      db_key="${BASH_REMATCH[1]}"
      db_value="${BASH_REMATCH[2]}"
      db_rest="${db_rest:${#BASH_REMATCH[0]}}"
    else
      db_guard_shape "keyword text that is not a plain key=value token"
    fi
    db_key_lower="${db_key,,}"
    case "$db_key_lower" in
    hostaddr | service)
      db_guard_refuse "hostaddr=/service= in DATABASE_URL: the checked host must be the only destination"
      ;;
    esac
    if [ "$db_key_lower" != "host" ]; then
      db_guard_param_allowed "$db_key_lower" ||
        db_guard_shape "keyword parameter '$db_key' is not allowlisted"
    fi
    case "$db_seen_params" in
    *" $db_key_lower "*) db_guard_shape "duplicate keyword parameter '$db_key_lower'" ;;
    esac
    db_seen_params="$db_seen_params$db_key_lower "
    if [[ ! "$db_value" =~ $db_re_value ]]; then
      db_guard_shape "keyword value outside the allowlist"
    fi
    # A second '=' inside a value is how a glued pair hides
    # (dbname=app,host=evil); only a password may contain one.
    if [ "$db_key_lower" != "password" ]; then
      case "$db_value" in
      *=*) db_guard_shape "'=' inside the value of '$db_key_lower'" ;;
      esac
    fi
    case "$db_key_lower" in
    host)
      case "${db_value,,}" in
      *,* | *%2c*)
        db_guard_refuse "multi-host DATABASE_URL '$db_value': exactly one checked destination is allowed"
        ;;
      esac
      case "$db_value" in
      -*) db_guard_shape "host outside the allowlist" ;;
      esac
      if [[ ! "$db_value" =~ $db_re_keyword_host ]]; then
        db_guard_shape "host outside the allowlist"
      fi
      # Keyword hosts are not percent-decoded by libpq; only %2e is
      # normalized (for the Supabase check), any other '%' refuses.
      db_host_lower="${db_value,,}"
      db_host_pct="${db_host_lower//%2e/}"
      case "$db_host_pct" in
      *%*) db_guard_shape "percent-encoding in the host other than %2e" ;;
      esac
      db_host="${db_host_lower//%2e/.}"
      ;;
    port) db_guard_check_port "$db_value" ;;
    dbname | user)
      if [[ ! "$db_value" =~ $db_re_name ]]; then
        db_guard_shape "$db_key_lower outside the allowlist"
      fi
      ;;
    esac
  done
  ;;
*)
  # --- Shape 3: bare database name -------------------------------------
  case "$db_url" in
  [!A-Za-z0-9_]* | *[!A-Za-z0-9_.-]*)
    db_guard_shape "not a URI, key=value pairs, or a bare database name"
    ;;
  esac
  db_host=""
  ;;
esac

# Destination decision on the normalized host: lowercased, %2f/%2e
# decoded. A trailing dot is stripped only to recognize a Supabase
# host (refused outright, override or not); any other trailing-dot
# host is refused as a shape this gate does not accept, exactly as
# localhost. was refused before.
db_host="${db_host,,}"
case "$db_host" in
/*) ;;
*.)
  db_host_stripped="${db_host%.}"
  case "$db_host_stripped" in
  supabase.co | *.supabase.co | pooler.supabase.com | *.pooler.supabase.com)
    db_guard_refuse "Supabase host '$db_host': this gate is destructive and must only run on a throwaway Postgres, never a Supabase project"
    ;;
  esac
  db_guard_shape "host '$db_host' with a trailing dot"
  ;;
esac
case "$db_host" in
supabase.co | *.supabase.co | pooler.supabase.com | *.pooler.supabase.com)
  db_guard_refuse "Supabase host '$db_host': this gate is destructive and must only run on a throwaway Postgres, never a Supabase project"
  ;;
"" | localhost | 127.0.0.1 | ::1 | postgres | host.docker.internal | /*) ;;
*)
  if [ "$db_guard_allow_nonlocal" != "1" ] || [ "${CI_DB_ALLOW_NONLOCAL:-}" != "1" ]; then
    if [ "$db_guard_allow_nonlocal" = "1" ]; then
      db_guard_refuse "non-local host '$db_host': point DATABASE_URL at a throwaway local Postgres, or set CI_DB_ALLOW_NONLOCAL=1 for a throwaway remote instance"
    else
      db_guard_refuse "non-local host '$db_host': this gate is destructive and only runs on a throwaway local Postgres; no nonlocal override exists"
    fi
  fi
  ;;
esac
