// Guards the single-source-of-truth rule for SQL (docs/database-security.md):
// supabase/migrations/ is canonical for everything new; the legacy
// docs/sql + drizzle copies of phase 01 are frozen and must stay identical
// to each other, and no new SQL may be added to the legacy locations.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const LEGACY_PAIRS = [
  ["docs/sql/phase01_core.sql", "drizzle/migrations/0000_madrasti_core_foundation.sql"],
  ["docs/sql/phase01_grants.sql", "drizzle/migrations/0001_madrasti_least_privilege_grants.sql"],
];
const MIGRATION_NAME = /^\d{14}_[a-z0-9_]+\.sql$/;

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
for (const file of readdirSync("supabase/migrations")) {
  if (!MIGRATION_NAME.test(file)) {
    problems.push(`migration name must be <14-digit timestamp>_<snake_case>.sql: ${file}`);
  }
}

// Plan feature gate (phase 06): every create_organization definition in
// the canonical migrations must start only entitled features, and every
// module backfill into organization_features must be plan-gated. The
// frozen phase-01 definition in docs/sql is exempt: phase 06 replaces it
// before any organization is created in the rollout order, and the
// hardening migration asserts the gate trigger/policies exist.
for (const file of readdirSync("supabase/migrations")) {
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  if (
    sql.includes("create or replace function public.create_organization") &&
    !sql.includes("feature_entitled(_org, f.key)")
  ) {
    problems.push(`plan gate missing in create_organization: supabase/migrations/${file}`);
  }
  if (
    /insert into public\.organization_features[\s\S]{0,200}?select o\.id/.test(sql) &&
    !sql.includes("feature_entitled(o.id,")
  ) {
    problems.push(
      `plan gate missing in organization_features backfill: supabase/migrations/${file}`,
    );
  }
}
const phase06 = readFileSync("supabase/migrations/20261223233800_phase06_db_security.sql", "utf8");
for (const needle of [
  "organization_features_guard",
  "sync_organization_features(_org)",
  "subscription_plans_features_sync",
  "revoke execute on function public.rls_auto_enable()",
]) {
  if (!phase06.includes(needle)) {
    problems.push(`plan gate piece missing in phase 06: ${needle}`);
  }
}
const hardening = readFileSync("supabase/migrations/20261224043000_pre_live_hardening.sql", "utf8");
if (!hardening.includes("revoke execute on function public.rls_auto_enable()")) {
  problems.push("rls_auto_enable revocation missing in pre-live hardening");
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("SQL source check passed: legacy copies identical, migrations canonical.");
