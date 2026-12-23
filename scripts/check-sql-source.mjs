// Guards the single-source-of-truth rule for SQL (docs/database-security.md):
// supabase/migrations/ is canonical for everything, including the phase-01
// baseline; the legacy docs/sql + drizzle copies of phase 01 are a frozen
// archive and must stay identical to each other and to the baseline bodies,
// and no new SQL may be added to the legacy locations.
//
// Migration rules enforced here:
// - names are <14-digit UTC timestamp>_<snake_case>.sql, timestamps are
//   unique, calendar-valid, and increase together with the phase number;
// - no migration file is empty (or whitespace/comments only);
// - every migration is pinned by SHA-256 in supabase/migrations-manifest.json.
//   A merged/applied migration must never be edited: the fix is always a new
//   migration. Adding a brand-new migration appends its hash to the manifest
//   in the same PR (`node scripts/check-sql-source.mjs --write-manifest`
//   only ever appends new entries; it refuses to change or drop an existing
//   entry, so it cannot bless a tampered migration). A PR that changes an
//   existing manifest hash is a red flag for the Tech Lead to reject, unless
//   it is the documented pre-live renumbering decision.
// - known future timestamps (phases 07-10 in this stack, 11 when it lands)
//   are reported as a notice, not a failure: renumbering them is a Tech Lead
//   decision. Until then, no new migration may carry a timestamp less than
//   or equal to the latest existing timestamp, or it would sort into the
//   middle of the already-reviewed sequence. The single documented
//   exception is the phase-01 guard below: it must sort before the core
//   baseline creates any table, because it revokes the platform default
//   privileges that would otherwise grant anon/authenticated full rights
//   on every new table/sequence/function, and it revokes EXECUTE on the
//   platform rls_auto_enable() function (the two advisor WARNs);
// - supabase/config.toml must carry the verified live project ref, so a
//   linked CLI command can never silently target another project.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LEGACY_PAIRS = [
  ["docs/sql/phase01_core.sql", "drizzle/migrations/0000_madrasti_core_foundation.sql"],
  ["docs/sql/phase01_grants.sql", "drizzle/migrations/0001_madrasti_least_privilege_grants.sql"],
];
// Baseline migration -> frozen docs/sql copy its body must match exactly.
// Only a comment-only header may precede the frozen body.
const BASELINES = [
  ["supabase/migrations/20261223233700_phase01_core.sql", "docs/sql/phase01_core.sql"],
  ["supabase/migrations/20261223233701_phase01_grants.sql", "docs/sql/phase01_grants.sql"],
];
const MANIFEST_PATH = "supabase/migrations-manifest.json";
// The guard sorts before the core baseline on purpose (see header). Its
// required statements are pinned here so the lockdown cannot be weakened
// silently; changing them is a Tech Lead decision in the same PR.
const GUARD_MIGRATION = "supabase/migrations/20261223233659_phase01_default_privileges.sql";
const GUARD_REQUIRED = [
  "alter default privileges in schema public revoke all on tables from public, anon, authenticated;",
  "alter default privileges in schema public revoke all on sequences from public, anon, authenticated;",
  "alter default privileges in schema public revoke execute on functions from public, anon, authenticated;",
  // Global form: the built-in PUBLIC EXECUTE default for new functions is
  // not removed by the schema-scoped statement (verified on Postgres).
  "alter default privileges revoke execute on functions from public;",
  "revoke execute on function public.rls_auto_enable()",
];
const CONFIG_PATH = "supabase/config.toml";
const EXPECTED_PROJECT_ID = "lprrpexfdfpfegyqnjny";
const MIGRATION_NAME = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const PHASE_IN_NAME = /(?:^|_)phase(\d+)(?:_|$)/;

const problems = [];
const notices = [];

function read(path) {
  return readFileSync(path);
}

function hashBytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function hash(path) {
  return hashBytes(read(path));
}

function isEffectivelyEmpty(bytes) {
  const text = bytes.toString("utf8");
  const withoutComments = text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .trim();
  return withoutComments.length === 0;
}

function sqlFilesUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sqlFilesUnder(path));
    else if (entry.name.endsWith(".sql")) found.push(path);
  }
  return found;
}

// --- frozen legacy archive: identical pairs, no new SQL, never empty -------
for (const [a, b] of LEGACY_PAIRS) {
  for (const path of [a, b]) {
    if (!existsSync(path)) problems.push(`frozen legacy SQL is missing: ${path}`);
    else if (isEffectivelyEmpty(read(path))) problems.push(`SQL file is empty: ${path}`);
  }
  if (existsSync(a) && existsSync(b) && hash(a) !== hash(b)) {
    problems.push(`legacy SQL drift: ${a} != ${b}`);
  }
}
const allowedDocsSql = new Set(LEGACY_PAIRS.map(([a]) => a));
for (const path of sqlFilesUnder("docs/sql")) {
  if (!allowedDocsSql.has(path)) {
    problems.push(`new SQL belongs in supabase/migrations/, not ${path}`);
  }
}
const allowedDrizzleSql = new Set(LEGACY_PAIRS.map(([, b]) => b));
for (const path of sqlFilesUnder("drizzle")) {
  if (!allowedDrizzleSql.has(path)) {
    problems.push(`new SQL belongs in supabase/migrations/, not ${path} (drizzle is frozen)`);
  }
}

// --- baseline bodies match the frozen docs/sql copies ----------------------
for (const [baseline, frozen] of BASELINES) {
  if (!existsSync(baseline)) {
    problems.push(`phase-01 baseline migration is missing: ${baseline}`);
    continue;
  }
  if (!existsSync(frozen)) continue; // already reported above
  const baselineBytes = read(baseline);
  const frozenBytes = read(frozen);
  if (
    baselineBytes.length <= frozenBytes.length ||
    !baselineBytes.subarray(baselineBytes.length - frozenBytes.length).equals(frozenBytes)
  ) {
    problems.push(`baseline body drift: ${baseline} must end with the exact frozen ${frozen}`);
    continue;
  }
  const header = baselineBytes
    .subarray(0, baselineBytes.length - frozenBytes.length)
    .toString("utf8");
  const headerLines = header.split("\n").filter((line) => line.trim().length > 0);
  if (headerLines.length === 0 || headerLines.some((line) => !line.trimStart().startsWith("--"))) {
    problems.push(`baseline header must be a non-empty comment-only block: ${baseline}`);
  }
}

// --- baseline guard + project identity --------------------------------------
if (!existsSync(GUARD_MIGRATION)) {
  problems.push(
    `phase-01 default-privileges guard is missing: ${GUARD_MIGRATION}. ` +
      `It must sort before the core baseline so no table is born with ` +
      `anon/authenticated default privileges.`,
  );
} else {
  const guardSql = read(GUARD_MIGRATION).toString("utf8").replace(/\s+/g, " ").toLowerCase();
  for (const statement of GUARD_REQUIRED) {
    if (!guardSql.includes(statement)) {
      problems.push(`baseline guard is missing a required statement: ${statement}`);
    }
  }
  const coreName = BASELINES[0][0].split("/").pop();
  const guardName = GUARD_MIGRATION.split("/").pop();
  if (!(guardName < coreName)) {
    problems.push(`baseline guard ${guardName} must sort before the core baseline ${coreName}`);
  }
}
if (!existsSync(CONFIG_PATH)) {
  problems.push(`Supabase config is missing: ${CONFIG_PATH}`);
} else {
  const config = read(CONFIG_PATH).toString("utf8");
  const projectId = /^project_id\s*=\s*"([^"]*)"/m.exec(config)?.[1];
  if (projectId !== EXPECTED_PROJECT_ID) {
    problems.push(
      `${CONFIG_PATH} project_id must be the verified live ref ` +
        `${EXPECTED_PROJECT_ID}, found ${projectId ?? "(none)"}. ` +
        `Changing the target project is a Tech Lead decision; update ` +
        `EXPECTED_PROJECT_ID in this script in the same PR.`,
    );
  }
}

// --- migration inventory: names, uniqueness, phase order, emptiness --------
const migrations = [];
for (const entry of readdirSync("supabase/migrations", { withFileTypes: true })) {
  const path = join("supabase/migrations", entry.name);
  if (!entry.isFile()) {
    problems.push(`unexpected non-file entry in supabase/migrations/: ${entry.name}`);
    continue;
  }
  const match = MIGRATION_NAME.exec(entry.name);
  if (!match) {
    problems.push(`migration name must be <14-digit timestamp>_<snake_case>.sql: ${entry.name}`);
    continue;
  }
  const [, timestamp, slug] = match;
  const parsed = new Date(
    Date.UTC(
      Number(timestamp.slice(0, 4)),
      Number(timestamp.slice(4, 6)) - 1,
      Number(timestamp.slice(6, 8)),
      Number(timestamp.slice(8, 10)),
      Number(timestamp.slice(10, 12)),
      Number(timestamp.slice(12, 14)),
    ),
  );
  const roundTrip = Number.isNaN(parsed.getTime())
    ? ""
    : parsed.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  if (roundTrip !== timestamp) {
    problems.push(`migration timestamp is not a valid UTC date/time: ${entry.name}`);
  }
  const bytes = read(path);
  if (statSync(path).size === 0 || isEffectivelyEmpty(bytes)) {
    problems.push(`migration file is empty: ${path}`);
  }
  const phaseMatch = PHASE_IN_NAME.exec(slug);
  migrations.push({
    name: entry.name,
    path,
    timestamp,
    date: parsed,
    phase: phaseMatch ? Number(phaseMatch[1]) : null,
    sha256: hashBytes(bytes),
  });
}
migrations.sort((a, b) => a.name.localeCompare(b.name));

const byTimestamp = new Map();
for (const migration of migrations) {
  const clash = byTimestamp.get(migration.timestamp);
  if (clash) {
    problems.push(
      `duplicate migration timestamp ${migration.timestamp}: ${clash} and ${migration.name}`,
    );
  } else {
    byTimestamp.set(migration.timestamp, migration.name);
  }
}

// Sorted by timestamp, phase numbers must never go backwards (the two
// phase-01 baseline files share phase 1; every later phase sorts after all
// earlier phases). Migrations without a phase in the name are exempt.
let highestPhase = null;
let highestPhaseName = null;
for (const migration of migrations) {
  if (migration.phase === null) continue;
  if (highestPhase !== null && migration.phase < highestPhase) {
    problems.push(
      `migration phase order broken: ${migration.name} is phase ${migration.phase} but sorts ` +
        `after ${highestPhaseName} (phase ${highestPhase}); timestamps must increase with phase`,
    );
  } else if (highestPhase === null || migration.phase > highestPhase) {
    highestPhase = migration.phase;
    highestPhaseName = migration.name;
  }
}

// Future timestamps: notice only (see header). The binding rule is that a
// new migration's timestamp must exceed the latest existing one.
const now = new Date();
const future = migrations.filter((migration) => migration.date > now);
if (future.length > 0 && migrations.length > 0) {
  const latest = migrations[migrations.length - 1].timestamp;
  notices.push(
    `notice: ${future.length} migration(s) carry future timestamps ` +
      `(${future.map((migration) => migration.name).join(", ")}). This is the known ` +
      `pre-live state; renumbering is a Tech Lead decision. Rule until then: no new ` +
      `migration with a timestamp <= ${latest} (the latest existing timestamp), ` +
      `except the documented phase-01 default-privileges guard, which must sort ` +
      `before the core baseline.`,
  );
}

// --- hash manifest: merged migrations are immutable ------------------------
let manifest = null;
if (!existsSync(MANIFEST_PATH)) {
  problems.push(`migration hash manifest is missing: ${MANIFEST_PATH}`);
} else {
  try {
    manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  } catch {
    problems.push(`migration hash manifest is not valid JSON: ${MANIFEST_PATH}`);
  }
}
if (manifest !== null) {
  if (
    manifest.algorithm !== "sha256" ||
    typeof manifest.migrations !== "object" ||
    manifest.migrations === null ||
    Array.isArray(manifest.migrations)
  ) {
    problems.push(`migration hash manifest must be { algorithm: "sha256", migrations: {...} }`);
    manifest = null;
  }
}

if (manifest !== null) {
  const recorded = manifest.migrations;
  const currentNames = new Set(migrations.map((migration) => migration.name));
  const unrecorded = [];

  for (const migration of migrations) {
    const expected = recorded[migration.name];
    if (expected === undefined) {
      unrecorded.push(migration);
    } else if (expected !== migration.sha256) {
      problems.push(
        `migration was modified after being recorded in ${MANIFEST_PATH}: ${migration.name}. ` +
          `Merged/applied migrations are immutable; revert it and ship the fix as a new ` +
          `migration instead of updating the manifest hash.`,
      );
    }
  }
  for (const name of Object.keys(recorded)) {
    if (!currentNames.has(name)) {
      problems.push(
        `manifest records a migration that no longer exists: ${name}. ` +
          `Renaming or deleting a recorded migration breaks applied history.`,
      );
    }
  }

  if (process.argv.includes("--write-manifest")) {
    if (problems.length > 0) {
      console.error(
        "Refusing to update the manifest while problems exist " +
          "(--write-manifest only appends hashes for brand-new migrations):",
      );
      console.error(problems.join("\n"));
      process.exit(1);
    }
    if (unrecorded.length === 0) {
      console.log("Manifest already records every migration; nothing appended.");
      process.exit(0);
    }
    for (const migration of unrecorded) recorded[migration.name] = migration.sha256;
    const sorted = Object.fromEntries(
      Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b)),
    );
    writeFileSync(
      MANIFEST_PATH,
      `${JSON.stringify({ algorithm: "sha256", migrations: sorted }, null, 2)}\n`,
    );
    console.log(
      `Appended ${unrecorded.length} new migration hash(es) to ${MANIFEST_PATH}: ` +
        unrecorded.map((migration) => migration.name).join(", "),
    );
    process.exit(0);
  }

  for (const migration of unrecorded) {
    problems.push(
      `migration is not recorded in ${MANIFEST_PATH}: ${migration.name}. ` +
        `Run \`node scripts/check-sql-source.mjs --write-manifest\` and commit the ` +
        `manifest in the same PR.`,
    );
  }
}

for (const notice of notices) console.log(notice);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `SQL source check passed: ${migrations.length} migrations canonical and hash-pinned, ` +
    "phase-01 guard precedes the baseline, baseline matches the frozen copies, " +
    "legacy locations frozen, config project ref verified.",
);
