// Guards the single-source-of-truth rule for SQL (docs/database-security.md):
// supabase/migrations/ is canonical for everything new; the legacy
// docs/sql + drizzle copies of phase 01 are frozen and must stay identical
// to each other, and no new SQL may be added to the legacy locations.
//
// It also enforces the least-privilege migration pattern the pre-live review
// found broken: every new table revokes Supabase default grants in the same
// migration, every new function revokes execute in the same migration
// (PostgreSQL gives new functions PUBLIC execute by default and default
// privileges cannot remove it), every security-definer function pins
// search_path, and create_organization must gate features through
// sync_organization_features instead of enabling everything available.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const LEGACY_PAIRS = [
  ["docs/sql/phase01_core.sql", "drizzle/migrations/0000_madrasti_core_foundation.sql"],
  ["docs/sql/phase01_grants.sql", "drizzle/migrations/0001_madrasti_least_privilege_grants.sql"],
];
const MIGRATION_NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;

function hash(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const problems = [];
for (const [a, b] of LEGACY_PAIRS) {
  if (hash(a) !== hash(b)) problems.push(`legacy SQL drift: ${a} != ${b}`);
}
for (const file of readdirSync("docs/sql")) {
  if (!LEGACY_PAIRS.some(([a]) => a === `docs/sql/${file}`)) {
    problems.push(`new SQL belongs in supabase/migrations/, not docs/sql/${file}`);
  }
}

const seenTimestamps = new Map();
for (const file of readdirSync("supabase/migrations").sort()) {
  const match = MIGRATION_NAME.test(file) ? file.match(MIGRATION_NAME) : null;
  if (!match) {
    problems.push(`migration name must be <14-digit timestamp>_<snake_case>.sql: ${file}`);
    continue;
  }
  if (seenTimestamps.has(match[1])) {
    problems.push(
      `duplicate migration timestamp ${match[1]}: ${seenTimestamps.get(match[1])} and ${file}`,
    );
  }
  seenTimestamps.set(match[1], file);

  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  for (const [, table] of sql.matchAll(/create table (?:if not exists )?public\.(\w+)/g)) {
    if (!new RegExp(`revoke all on[^;]*public\\.${table}\\b`).test(sql)) {
      problems.push(
        `${file}: table public.${table} has no default-grant revoke in the same migration`,
      );
    }
  }
  for (const [, fn] of sql.matchAll(/create or replace function public\.(\w+)/g)) {
    if (!new RegExp(`revoke execute on function public\\.${fn}\\b`).test(sql)) {
      problems.push(`${file}: function public.${fn} has no execute revoke in the same migration`);
    }
  }
  for (const [statement] of sql.matchAll(/create or replace function[^;]*?as \$\$/gs)) {
    if (/security definer/i.test(statement) && !/set search_path\s*=/i.test(statement)) {
      problems.push(
        `${file}: security definer function without pinned search_path: ${statement.slice(0, 80)}...`,
      );
    }
  }
  if (
    /create or replace function public\.create_organization/.test(sql) &&
    !sql.includes("sync_organization_features(_org, _plan_id)")
  ) {
    problems.push(`${file}: create_organization must gate features via sync_organization_features`);
  }
  if (
    /insert into public\.organization_features[^;]*select[^;]*from public\.platform_features f where f\.is_available;/s.test(
      sql,
    )
  ) {
    problems.push(
      `${file}: ungated organization_features insert (enables every available feature)`,
    );
  }
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  "SQL source check passed: legacy copies identical, migrations canonical, grants gated.",
);
