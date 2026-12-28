// Negative tests for the quality gates themselves: a gate that cannot fail
// is decoration. Each case builds a minimal fixture tree, breaks one rule,
// and asserts the checker rejects it; the intact fixture must pass.
// Run with: bun run test:scripts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import { lockedPackages } from "./audit-deps.mjs";
import { classifyBuildOutput } from "./check-build.mjs";
import {
  collectPages,
  confirmationToken,
  resolveExpectedProjectRef,
  membershipDeviations,
  parseArgs,
  planCleanup,
  validateDestination,
  validateManifest,
} from "./qa-cleanup.mjs";
import {
  ORG_ROLES,
  parseSeedArgs,
  PLATFORM_ROLE,
  seedSummary,
  validateSeedManifest,
} from "./qa-seed.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const roots = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "madrasti-gate-"));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

function run(script, root) {
  const result = spawnSync(process.execPath, [join(here, script), root], {
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

// sha256 of "select 1;\n", the fixture migration body below.
const PHASE06_HASH = "4a45092ccf992ea92250053a80b931b787924ba61648f420555511b84f10ab6c";
const manifestFor = (migrations) => JSON.stringify({ algorithm: "sha256", migrations });

const EMPTY_TYPES =
  "export type Database = {\n  public: {\n    Tables: {\n      [_ in never]: never\n    }\n" +
  "    Views: {\n      [_ in never]: never\n    }\n    Functions: {\n      [_ in never]: never\n    }\n" +
  "    Enums: {\n      [_ in never]: never\n    }\n  }\n};\n";

const SQL_BASE = {
  "docs/sql/phase01_core.sql": "core\n",
  "drizzle/migrations/0000_madrasti_core_foundation.sql": "core\n",
  "docs/sql/phase01_grants.sql": "grants\n",
  "drizzle/migrations/0001_madrasti_least_privilege_grants.sql": "grants\n",
  "supabase/migrations/20261223233800_phase06.sql": "select 1;\n",
  "supabase/migrations-manifest.json": manifestFor({
    "20261223233800_phase06.sql": PHASE06_HASH,
  }),
  "supabase/tests/ci_bootstrap.sql": "select 1;\n",
  "supabase/tests/tenant_isolation.sql":
    "do $$ begin raise exception 'T1 broken'; raise exception 'TESTS_PASSED 1'; end $$;\n",
  "supabase/tests/expected-counts.txt": "tenant_isolation 1\n",
  "src/integrations/supabase/types.ts": EMPTY_TYPES,
  "expo/integrations/supabase/types.ts": EMPTY_TYPES,
  "supabase/rollback/06_phase06_rollback.sql":
    "-- Reverts migration 20261223233800\n" +
    "-- set madrasti.rollback_confirm = 'phase06';\n" +
    "select 'ROLLBACK_PHASE06_OK' as rollback_marker;\n",
};

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("check-sql-source", () => {
  it("accepts an intact tree", () => {
    const { status, output } = run("check-sql-source.mjs", fixture(SQL_BASE));
    assert.equal(status, 0, output);
  });

  it("rejects legacy drift", () => {
    const root = fixture({ ...SQL_BASE, "docs/sql/phase01_core.sql": "changed\n" });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /legacy SQL drift/);
  });

  it("rejects new SQL in legacy locations", () => {
    const root = fixture({ ...SQL_BASE, "docs/sql/phase99.sql": "select 1;\n" });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /new SQL belongs in supabase\/migrations/);
  });

  it("rejects duplicate migration timestamps", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_other.sql": "select 2;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /duplicate migration timestamp/);
  });

  it("rejects a migration whose hash drifted from the manifest", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_phase06.sql": "select 2;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /migration hash drift: supabase\/migrations\/20261223233800_phase06\.sql/);
  });

  it("rejects a migration missing from the manifest", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations-manifest.json": manifestFor({}),
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(
      output,
      /migration missing from supabase\/migrations-manifest\.json: supabase\/migrations\/20261223233800_phase06\.sql/,
    );
  });

  it("rejects a manifest entry with no migration file", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations-manifest.json": manifestFor({
        "20261223233800_phase06.sql": PHASE06_HASH,
        "20261224000000_ghost.sql": PHASE06_HASH,
      }),
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /manifest entry has no migration file: 20261224000000_ghost\.sql/);
  });

  it("rejects a missing migrations manifest", () => {
    const { "supabase/migrations-manifest.json": _omitted, ...withoutManifest } = SQL_BASE;
    const { status, output } = run("check-sql-source.mjs", fixture(withoutManifest));
    assert.equal(status, 1);
    assert.match(output, /missing supabase\/migrations-manifest\.json/);
  });

  it("rejects a suite without a pinned count", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/pre_live_hardening.sql": "raise exception 'TESTS_PASSED 38';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /pre_live_hardening has no pinned count/);
  });

  it("rejects a suite raising two TESTS_PASSED markers", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql":
        "raise exception 'TESTS_PASSED 1'; raise exception 'TESTS_PASSED 1';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /exactly one TESTS_PASSED marker, found 2/);
  });

  it("rejects a marker that only appears in a comment", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql": "-- TESTS_PASSED 1\nselect 1;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /exactly one TESTS_PASSED marker, found 0/);
  });

  it("rejects assertion labels duplicated across suites", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/finance.sql": "raise exception 'T1 finance';\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 1\nfinance 1\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /assertion label T1 is used by both/);
  });

  it("rejects letter-digit assertion labels duplicated across suites", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/tenant_isolation.sql":
        "do $$ begin raise exception 'T16r2 broken'; raise exception 'TESTS_PASSED 1'; end $$;\n",
      "supabase/tests/attendance.sql": "raise exception 'T16r2 attendance';\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 1\nattendance 1\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /assertion label T16r2 is used by both/);
  });

  it("rejects pre-live H labels duplicated across suites", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/tests/pre_live_hardening.sql":
        "do $$ begin raise exception 'H5a broken'; raise exception 'TESTS_PASSED 1'; end $$;\n",
      "supabase/tests/other.sql": "raise exception 'H5a other';\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 1\npre_live_hardening 1\nother 1\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /assertion label H5a is used by both/);
  });

  it("rejects stale generated types for a quoted migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql":
        'create table "public"."students" (id int);\n',
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects stale generated types for an unqualified migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table students (id int);\n",
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects a same-named types key that is not a Tables Row entry", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table public.students (id int);\n",
      "src/integrations/supabase/types.ts":
        "export type Database = {\n  public: {\n    Functions: {\n      students: {\n        Args: { id: string }\n      }\n    }\n  }\n};\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  it("rejects stale generated types for a new migration table", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261224010000_school.sql": "create table public.students (id int);\n",
      "src/integrations/supabase/types.ts": "export type Database = { public: {} };\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /types\.ts is stale: table public\.students/);
  });

  // Column/function-level drift (SUPA-G4-01 / BE-G5-01): a table-level
  // guard passed while disabled_by_plan and 15 RPCs were missing.
  const driftMigration =
    "create table public.organization_features (\n" +
    "  organization_id uuid not null,\n" +
    "  -- a comment, with commas, must not become columns\n" +
    "  enabled boolean not null default false\n" +
    ");\n" +
    "alter table public.organization_features\n" +
    "  add column if not exists disabled_by_plan boolean not null default false;\n" +
    "create or replace function public.set_organization_feature(\n" +
    "  _org uuid, _feature text, _enabled boolean\n" +
    ") returns void language plpgsql as $$ begin end $$;\n" +
    "create or replace function public.guard_feature() returns trigger\n" +
    "language plpgsql as $$ begin return new; end $$;\n";
  const driftTypes = (extraRow, extraFn) =>
    "export type Database = {\n  public: {\n    Tables: {\n" +
    "      organization_features: {\n        Row: {\n" +
    "          disabled_by_plan: boolean\n          enabled: boolean\n" +
    extraRow +
    "          organization_id: string\n        }\n        Insert: {\n" +
    "          disabled_by_plan?: boolean\n          enabled?: boolean\n" +
    "          organization_id: string\n        }\n        Update: {\n" +
    "          disabled_by_plan?: boolean\n          enabled?: boolean\n" +
    "          organization_id?: string\n        }\n      }\n    }\n" +
    "    Views: {\n      [_ in never]: never\n    }\n    Functions: {\n" +
    extraFn +
    "    }\n    Enums: {\n      [_ in never]: never\n    }\n  }\n};\n";
  const featureFn =
    "      set_organization_feature: {\n        Args: {\n" +
    "          _enabled: boolean\n          _feature: string\n          _org: string\n" +
    "        }\n        Returns: undefined\n      }\n";
  const driftFixture = (types) =>
    fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_phase06.sql": driftMigration,
      "supabase/migrations-manifest.json": manifestFor({
        "20261223233800_phase06.sql": createHash("sha256").update(driftMigration).digest("hex"),
      }),
      "src/integrations/supabase/types.ts": types,
      "expo/integrations/supabase/types.ts": types,
    });

  it("accepts types matching columns and non-trigger functions exactly", () => {
    const { status, output } = run("check-sql-source.mjs", driftFixture(driftTypes("", featureFn)));
    assert.equal(status, 0, output);
    assert.match(output, /1 table\(s\)\/3 column\(s\) and 1 non-trigger function\(s\)/);
  });

  it("rejects a column missing from generated types (disabled_by_plan drift)", () => {
    const types = driftTypes("", featureFn).replaceAll("disabled_by_plan", "disabled_by_plans");
    const { status, output } = run("check-sql-source.mjs", driftFixture(types));
    assert.equal(status, 1);
    assert.match(
      output,
      /column public\.organization_features\.disabled_by_plan .* absent from Row/,
    );
    assert.match(output, /unknown column public\.organization_features\.disabled_by_plans/);
  });

  it("rejects a non-trigger function missing from generated types", () => {
    const { status, output } = run("check-sql-source.mjs", driftFixture(driftTypes("", "")));
    assert.equal(status, 1);
    assert.match(output, /function public\.set_organization_feature .* absent from Functions/);
  });

  it("rejects a function argument missing from generated types", () => {
    const types = driftTypes("", featureFn.replace("_enabled", "_enable"));
    const { status, output } = run("check-sql-source.mjs", driftFixture(types));
    assert.equal(status, 1);
    assert.match(output, /argument _enabled of public\.set_organization_feature is absent/);
  });

  it("rejects drift in the Expo types copy alone", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_phase06.sql": driftMigration,
      "supabase/migrations-manifest.json": manifestFor({
        "20261223233800_phase06.sql": createHash("sha256").update(driftMigration).digest("hex"),
      }),
      "src/integrations/supabase/types.ts": driftTypes("", featureFn),
      "expo/integrations/supabase/types.ts": EMPTY_TYPES,
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /expo\/integrations\/supabase\/types\.ts/);
  });
  it("accepts types for a function dropped and recreated in one migration", () => {
    const migration =
      driftMigration +
      "drop function if exists public.set_organization_feature(uuid, text, boolean);\n" +
      "create or replace function public.set_organization_feature(\n" +
      "  _org uuid, _feature text, _enabled boolean\n" +
      ") returns void language plpgsql as $$ begin end $$;\n";
    const root = fixture({
      ...SQL_BASE,
      "supabase/migrations/20261223233800_phase06.sql": migration,
      "supabase/migrations-manifest.json": manifestFor({
        "20261223233800_phase06.sql": createHash("sha256").update(migration).digest("hex"),
      }),
      "src/integrations/supabase/types.ts": driftTypes("", featureFn),
      "expo/integrations/supabase/types.ts": driftTypes("", featureFn),
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 0, output);
  });
});

describe("check-sql-source rollback completeness", () => {
  it("rejects a post-baseline migration without a rollback script", () => {
    const { "supabase/rollback/06_phase06_rollback.sql": _omitted, ...withoutRollback } = SQL_BASE;
    const { status, output } = run("check-sql-source.mjs", fixture(withoutRollback));
    assert.equal(status, 1);
    assert.match(output, /has no rollback script in supabase\/rollback\//);
  });

  it("rejects a rollback script without exactly one OK marker", () => {
    const root = fixture({
      ...SQL_BASE,
      "src/integrations/supabase/types.ts": EMPTY_TYPES,
      "expo/integrations/supabase/types.ts": EMPTY_TYPES,
      "supabase/rollback/06_phase06_rollback.sql":
        "-- Reverts migration 20261223233800\n-- madrasti.rollback_confirm\ncommit;\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /must select exactly one ROLLBACK_\*_OK marker, found 0/);
  });

  it("every rollback data-loss count is accumulated into _total (no dead guard)", () => {
    // Regression: 13_corrective070000 counted disabled_by_plan rows into
    // _n but never added them to _total, so its data-loss refusal could
    // never fire. Every `into _n;` in a rollback guard must accumulate.
    const dir = join(here, "..", "supabase", "rollback");
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql"))) {
      const text = readFileSync(join(dir, name), "utf8");
      for (const line of text.split("\n")) {
        if (line.includes("into _n;"))
          assert.ok(
            line.includes("_total := _total + _n"),
            `${name}: count not accumulated into _total: ${line.trim()}`,
          );
      }
    }
  });

  it("rejects a rollback script reverting an unknown migration", () => {
    const root = fixture({
      ...SQL_BASE,
      "supabase/rollback/99_ghost_rollback.sql":
        "-- Reverts migration 20261224999999\n-- madrasti.rollback_confirm\n" +
        "select 'ROLLBACK_GHOST_OK';\n",
    });
    const { status, output } = run("check-sql-source.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /reverts unknown migration 20261224999999/);
  });
});

const DOCS_BASE = {
  "README.md": "# Madrasti\n\nSee [quality](docs/quality.md).\n",
  "AGENTS.md": "# Agents\n",
  "docs/quality.md": "# Quality\n\nlint format:check typecheck test build\n",
  "package.json": JSON.stringify({
    scripts: {
      quality:
        "bun run lint && bun run format:check && bun run typecheck && bun run test && bun run build",
    },
  }),
};

describe("check-docs", () => {
  it("accepts an intact tree", () => {
    const { status, output } = run("check-docs.mjs", fixture(DOCS_BASE));
    assert.equal(status, 0, output);
  });

  it("rejects broken relative links", () => {
    const root = fixture({ ...DOCS_BASE, "README.md": "[gone](docs/gone.md)\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /broken relative link/);
  });

  it("rejects Lovable workflow instructions in entry documents", () => {
    const root = fixture({ ...DOCS_BASE, "AGENTS.md": "Ask Lovable to change the schema.\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /Lovable workflow instructions/);
  });

  it("rejects an undocumented quality step", () => {
    const root = fixture({ ...DOCS_BASE, "docs/quality.md": "# Quality\n\nlint only\n" });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /does not document quality step/);
  });

  it("does not count a longer step name as documenting its prefix", () => {
    const root = fixture({
      ...DOCS_BASE,
      "docs/quality.md": "# Quality\n\nlint:expo test:scripts\n",
      "package.json": JSON.stringify({
        scripts: { quality: "bun run lint && bun run test" },
      }),
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /does not document quality step: lint/);
  });

  // Pinned SQL numbers in prose must match expected-counts.txt and the
  // suite sources; stale counts once passed every gate silently.
  const PINNED_DOCS = {
    ...DOCS_BASE,
    "supabase/tests/expected-counts.txt": "tenant_isolation 2\nrls_p0 3\n",
    "supabase/tests/tenant_isolation.sql":
      "raise exception 'T1 broken'; raise exception 'T2 broken';\n",
    "supabase/tests/rls_p0.sql":
      "raise exception 'T3 broken'; raise exception 'T4 broken'; " +
      "raise exception 'T5 broken';\n",
  };

  it("accepts pinned SQL counts that match expected-counts", () => {
    const root = fixture({
      ...PINNED_DOCS,
      "README.md":
        "# Madrasti\n\n`tenant_isolation` 2 و`rls_p0` 3؛ المجموع 5 " +
        "و5 تسمية فريدة. الحزم بالأعداد المثبتة 2/3. " +
        "See [quality](docs/quality.md).\n",
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 0, output);
  });

  it("rejects a suite count drifting from expected-counts", () => {
    const root = fixture({
      ...PINNED_DOCS,
      "README.md": "# Madrasti\n\n`tenant_isolation` 99\n",
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /SQL suite tenant_isolation count 99 drifts/);
  });

  it("rejects a drifted count in the pinned slash list", () => {
    const root = fixture({
      ...PINNED_DOCS,
      "README.md": "# Madrasti\n\nالحزم الأربع بالأعداد المثبتة 2/4\n",
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /SQL suite rls_p0 count 4 in list 2\/4 drifts/);
  });

  it("rejects a stale assertion total and label count", () => {
    const root = fixture({
      ...PINNED_DOCS,
      "README.md": "# Madrasti\n\nالمجموع 7، و9 تسمية فريدة.\n",
    });
    const { status, output } = run("check-docs.mjs", root);
    assert.equal(status, 1);
    assert.match(output, /SQL assertion total 7 drifts/);
    assert.match(output, /unique assertion label count 9 drifts/);
  });
});

describe("ci-db destination guard", () => {
  function runCiDb(databaseUrl, extraEnv = {}) {
    const result = spawnSync("bash", [join(here, "ci-db.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        PGOPTIONS: "",
        PGDATABASE: "",
        ...extraEnv,
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("refuses a Supabase host before applying anything", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@db.example.supabase.co:5432/postgres",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host/);
  });

  it("refuses a Supabase pooler host", () => {
    const { status, output } = runCiDb(
      "postgres://postgres.example:postgres@aws-0-eu-west-1.pooler.supabase.com:6543/postgres",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host/);
  });

  // Dynamic proof, mirroring the static single-marker rule: a fake psql
  // stands in for the throwaway Postgres, and ci-db.sh runs against a
  // fixture tree (its own suites and pin), so the marker accounting is
  // tested without a database and without coupling to the real tree.
  const pinned = 7;
  function runCiDbWithFakePsql(
    suiteOutput,
    databaseUrl = "postgres://postgres:postgres@localhost:5432/throwaway",
    extraEnv = {},
  ) {
    // Fake psql: suite marker for ci-db, setup/assert markers and a
    // permanently "blocked" pg_stat_activity answer for the concurrency
    // harness, and an interactive stdin loop standing in for its two
    // FIFO sessions (echoing markers and identical session/payment ids,
    // refusing B's announcement). This proves ci-db actually runs the
    // harness after the suites, without a database.
    const fakePsql = [
      "#!/usr/bin/env bash",
      // B1 argv proof: every -f call echoes its arguments so tests can
      // assert the destination travels as --dbname=, never as an option.
      'case "$*" in *-f*) printf \'psql-args: %s\\n\' "$*" ;; esac',
      'case "$*" in',
      `*tenant_isolation*) printf '%s\\n' '${suiteOutput}' ;;`,
      "*concurrency/setup.sql*) echo CONCURRENCY_SETUP_OK ;;",
      "*concurrency/assert.sql*) echo 'CONCURRENCY_PASSED 3' ;;",
      "*pg_stat_activity*) echo 1 ;;",
      "*-f*) ;;",
      "*)",
      "  while IFS= read -r line; do",
      '    case "$line" in',
      "      *A_ANNOUNCEMENT*) echo 'A_ANNOUNCEMENT=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' ;;",
      "      *B_ANNOUNCEMENT*) echo 'ERROR: NOTIFICATION_RATE_LIMITED' ;;",
      "      *A_SESSION*) echo 'A_SESSION=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' ;;",
      "      *B_SESSION*) echo 'B_SESSION=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' ;;",
      "      *A_PAYMENT*) echo 'A_PAYMENT=cccccccc-cccc-4ccc-8ccc-cccccccccccc' ;;",
      "      *B_PAYMENT*) echo 'B_PAYMENT=cccccccc-cccc-4ccc-8ccc-cccccccccccc' ;;",
      "      *MARKER_*) echo \"$line\" | grep -o 'MARKER_[A-Z_]*' ;;",
      "    esac",
      "  done",
      "  ;;",
      "esac",
      "exit 0",
      "",
    ].join("\n");
    const root = fixture({
      "bin/psql": fakePsql,
      "scripts/ci-db.sh": readFileSync(join(here, "ci-db.sh"), "utf8"),
      "scripts/concurrency-harness.sh": readFileSync(join(here, "concurrency-harness.sh"), "utf8"),
      "scripts/concurrency/setup.sql": "select 1;\n",
      "scripts/concurrency/assert.sql": "select 1;\n",
      "scripts/db-guard.sh": readFileSync(join(here, "db-guard.sh"), "utf8"),
      "scripts/db-notice-classifier.sh": readFileSync(
        join(here, "db-notice-classifier.sh"),
        "utf8",
      ),
      "supabase/migrations/20261223233800_phase06.sql": "select 1;\n",
      "supabase/tests/ci_bootstrap.sql": "select 1;\n",
      "supabase/tests/tenant_isolation.sql": "select 1;\n",
      "supabase/tests/expected-counts.txt": `tenant_isolation ${pinned}\n`,
      "docs/sql/phase01_core.sql": "select 1;\n",
      "docs/sql/phase01_grants.sql": "select 1;\n",
    });
    chmodSync(join(root, "bin/psql"), 0o755);
    const result = spawnSync("bash", [join(root, "scripts/ci-db.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        DATABASE_URL: databaseUrl,
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        PGOPTIONS: "",
        PGDATABASE: "",
        ...extraEnv,
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("accepts exactly one marker with the pinned count", () => {
    const { status, output } = runCiDbWithFakePsql(`ERROR: TESTS_PASSED ${pinned}`);
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
    assert.match(output, /concurrency harness: CONCURRENCY_PASSED 3/);
  });

  it("rejects two markers even when the last count matches the pin", () => {
    const { status, output } = runCiDbWithFakePsql(`TESTS_PASSED ${pinned} TESTS_PASSED ${pinned}`);
    assert.equal(status, 1);
    assert.match(output, /reported 2 TESTS_PASSED markers/);
  });

  it("rejects a single marker whose count drifted from the pin", () => {
    const { status, output } = runCiDbWithFakePsql(`ERROR: TESTS_PASSED ${pinned - 1}`);
    assert.equal(status, 1);
    assert.match(output, new RegExp(`reported TESTS_PASSED ${pinned - 1}, pinned ${pinned}`));
  });

  it("rejects a suite that emits a WARNING even with the pinned marker", () => {
    const { status, output } = runCiDbWithFakePsql(
      `WARNING: something drifted\nERROR: TESTS_PASSED ${pinned}`,
    );
    assert.equal(status, 1);
    assert.match(output, /emitted an unclassified WARNING\/NOTICE/);
  });

  it("rejects a suite that emits a NOTICE even with the pinned marker", () => {
    const { status, output } = runCiDbWithFakePsql(
      `NOTICE: something drifted\nERROR: TESTS_PASSED ${pinned}`,
    );
    assert.equal(status, 1);
    assert.match(output, /emitted an unclassified WARNING\/NOTICE/);
  });

  // The published 150000 migration emits exactly one informational
  // NOTICE on a fresh database (drop policy if exists, line 171) and a
  // published migration is never edited, so the shared classifier
  // accepts that single exact line for that file only and fails closed
  // on any WARNING, any other NOTICE, a duplicate, or the same text
  // from another file.
  it("classifies only the single published-150000 NOTICE line", () => {
    const line =
      'psql:supabase/migrations/20261224150000_advisors_fk_indexes.sql:171: NOTICE:  policy "finance_number_sequences_deny_all" for relation "public.finance_number_sequences" does not exist, skipping';
    const file = "supabase/migrations/20261224150000_advisors_fk_indexes.sql";
    const check = (appliedFile, output) =>
      spawnSync(
        "bash",
        [
          "-c",
          '. "$1"; check_no_warning_notice "$2" "$3"',
          "classifier",
          join(here, "db-notice-classifier.sh"),
          appliedFile,
          output,
        ],
        { encoding: "utf8" },
      ).status;
    assert.equal(check(file, line), 0);
    assert.equal(check(file, ""), 0);
    assert.equal(check("supabase/migrations/other.sql", line), 1);
    assert.equal(check(file, `${line}\n${line}`), 1);
    assert.equal(check(file, "NOTICE: something else"), 1);
    assert.equal(check(file, `WARNING: drift\n${line}`), 1);
    assert.equal(check("", line), 1);
    assert.equal(check(file, `${line} NOTICE: extra`), 1);
  });

  it("wires the classifier into every database gate surface", () => {
    // No WARNING/NOTICE may bypass the classifier through a side door:
    // refusal steps, scalar fingerprint queries, the concurrency
    // harness sessions, and the reset step's scoped silence.
    const rollback = readFileSync(join(here, "ci-rollback.sh"), "utf8");
    assert.match(rollback, /refusal emitted an unclassified WARNING\/NOTICE/);
    assert.match(rollback, /scalar query emitted an unclassified WARNING\/NOTICE/);
    assert.match(rollback, /set client_min_messages = warning/);
    assert.doesNotMatch(rollback, /2>\/dev\/null/);
    const harness = readFileSync(join(here, "concurrency-harness.sh"), "utf8");
    assert.match(harness, /db-notice-classifier\.sh/);
    assert.match(harness, /raced session emitted an unclassified WARNING\/NOTICE/);
    assert.doesNotMatch(harness, /psql "\$DATABASE_URL"/);
  });

  it("refuses a non-local host without the explicit override", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@db.example.com:5432/app");
    assert.equal(status, 1);
    assert.match(output, /refusing non-local host/);
  });

  // VULN-1: libpq alternate destination parameters must not bypass the
  // checked authority host.
  it("refuses ?host= redirecting a local authority elsewhere", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?host=nonexistent.invalid",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses ?hostaddr= redirecting a local authority elsewhere", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?hostaddr=203.0.113.9",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses percent-encoded ?%68ost= in the query", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?%68ost=nonexistent.invalid",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses ?service= in the query", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost:5432/app?service=evil",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing host\/hostaddr\/service in the DATABASE_URL query/);
  });

  it("refuses a non-local PGHOST when the URL omits a host", () => {
    const { status, output } = runCiDb("postgres:///app", {
      PGHOST: "nonexistent.invalid",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing non-local PGHOST\/PGHOSTADDR/);
  });

  it("refuses a non-local PGHOSTADDR", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@localhost:5432/app", {
      PGHOSTADDR: "203.0.113.9",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing non-local PGHOST\/PGHOSTADDR/);
  });

  it("refuses PGSERVICE outright", () => {
    const { status, output } = runCiDb("postgres://postgres:postgres@localhost:5432/app", {
      PGSERVICE: "evil",
    });
    assert.equal(status, 1);
    assert.match(output, /refusing PGSERVICE/);
  });

  // I-01: session GUCs / an environment-named database are outside
  // the one-checked-destination contract.
  it("refuses PGOPTIONS and PGDATABASE from the environment", () => {
    for (const extra of [{ PGOPTIONS: "-c search_path=evil" }, { PGDATABASE: "other" }]) {
      const { status, output } = runCiDb("postgres://postgres:postgres@localhost:5432/app", extra);
      assert.equal(status, 1);
      assert.match(output, /refusing PG(OPTIONS|DATABASE)/);
    }
  });

  it("refuses the options parameter in URI and keyword forms", () => {
    for (const url of [
      "postgres://postgres:postgres@localhost:5432/app?options=-csearch_path%3Devil",
      "host=localhost dbname=app options=-csearch_path=evil",
    ]) {
      const { status, output } = runCiDb(url);
      assert.equal(status, 1, url);
      assert.match(output, /refusing/);
    }
  });

  it("refuses hostaddr= in a keyword connection string", () => {
    const { status, output } = runCiDb("host=localhost hostaddr=203.0.113.9 dbname=app");
    assert.equal(status, 1);
    assert.match(output, /refusing hostaddr=\/service= in DATABASE_URL/);
  });

  // F1: libpq keyword names are case-insensitive and allow whitespace
  // around '=', so the guard must normalize both or HOSTADDR = <addr>
  // / HOST = <remote> slip a second, unchecked destination past it.
  for (const keywordUrl of [
    "host=localhost HOSTADDR=203.0.113.9 dbname=app",
    "host=localhost hostaddr = 203.0.113.9 dbname=app",
    "host=localhost HoStAdDr = 203.0.113.9 dbname=app",
    "host=localhost SERVICE=evil dbname=app",
    "host=localhost service = evil dbname=app",
    "host=localhost SeRvIcE = evil dbname=app",
  ]) {
    it(`refuses alternate keyword destination: ${keywordUrl}`, () => {
      const { status, output } = runCiDb(keywordUrl);
      assert.equal(status, 1);
      assert.match(output, /refusing hostaddr=\/service= in DATABASE_URL/);
    });
  }

  for (const keywordUrl of [
    "HOST=nonexistent.invalid dbname=app",
    "host = nonexistent.invalid dbname=app",
    "HoSt = nonexistent.invalid dbname=app",
    "host\t=\tnonexistent.invalid dbname=app",
  ]) {
    it(`checks the normalized keyword host: ${keywordUrl}`, () => {
      const { status, output } = runCiDb(keywordUrl);
      assert.equal(status, 1);
      assert.match(output, /refusing non-local host 'nonexistent\.invalid'/);
    });
  }

  it("refuses a Supabase host in normalized keyword form", () => {
    const { status, output } = runCiDb("HoSt = db.example.supabase.co dbname=app");
    assert.equal(status, 1);
    assert.match(output, /refusing Supabase host 'db\.example\.supabase\.co'/);
  });

  it("accepts a clean keyword localhost through the guard", () => {
    const { status, output } = runCiDbWithFakePsql(
      `ERROR: TESTS_PASSED ${pinned}`,
      "HOST = localhost dbname=throwaway user=postgres",
    );
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
  });

  it("refuses a multi-host authority", () => {
    const { status, output } = runCiDb(
      "postgres://postgres:postgres@localhost,db.example.com:5432/app",
    );
    assert.equal(status, 1);
    assert.match(output, /refusing multi-host DATABASE_URL/);
  });

  // Rollback-gate vuln B1-B6: the destination guard is a strict
  // allowlist, so every bypass shape the independent gate proved
  // against the old sed/grep parser must refuse here, subforms
  // included. Each case is [label, DATABASE_URL, extraEnv, pattern].
  for (const [label, url, extraEnv, pattern] of [
    // B1: a leading '-' would be read by psql as an option, not a
    // destination (--dbname= can smuggle a whole connection string).
    ["B1 --host= option injection", "--host=evil.invalid", {}, /starting with '-'/],
    ["B1 -h option injection", "-hevil.invalid", {}, /starting with '-'/],
    [
      "B1 --dbname= option injection",
      "--dbname=host=evil.invalid dbname=app",
      {},
      /starting with '-'/,
    ],
    ["B1 -d option injection", "-dhost=evil.invalid", {}, /starting with '-'/],
    // B2: multi-host authorities hiding the comma behind a port.
    [
      "B2 multi-host with ports",
      "postgres://postgres@localhost:5432,evil.invalid:5432/app",
      {},
      /refusing multi-host DATABASE_URL/,
    ],
    [
      "B2 multi-host after bracketed IPv6 port",
      "postgres://postgres@[::1]:5432,evil.invalid:5432/app",
      {},
      /refusing multi-host DATABASE_URL/,
    ],
    [
      "B2 multi-host after socket-dir port",
      "postgres://postgres@%2Ftmp:5432,evil.invalid:5432/app",
      {},
      /refusing multi-host DATABASE_URL/,
    ],
    [
      "B2 encoded comma in host",
      "postgres://postgres@localhost%2cevil.invalid/app",
      {},
      /refusing multi-host DATABASE_URL/,
    ],
    [
      "B2 keyword multi-host",
      "host=localhost,evil.invalid dbname=app",
      {},
      /refusing multi-host DATABASE_URL/,
    ],
    // B3: "://" inside a keyword value must not flip classification
    // to URI and skip the host/hostaddr/service checks.
    [
      "B3 :// in keyword password hiding host=",
      "password=://localhost/ host=evil.invalid dbname=app",
      {},
      /unrecognized DATABASE_URL shape/,
    ],
    [
      "B3 :// in keyword password hiding hostaddr=",
      "password=://localhost/ host=localhost hostaddr=203.0.113.9",
      {},
      /unrecognized DATABASE_URL shape/,
    ],
    [
      "B3 :// in keyword password hiding service=",
      "password=://localhost/ service=evil",
      {},
      /unrecognized DATABASE_URL shape/,
    ],
    // B4: quoted/escaped/glued keyword values are refused outright
    // instead of being re-parsed differently from libpq.
    [
      "B4 quoted password carrying a fake host=",
      "host=evil.invalid password='x host=localhost'",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 quoted application_name carrying a fake host=",
      "host=evil.invalid application_name=' host=localhost'",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 quoted options carrying a fake host=",
      "host=evil.invalid options='-c x=1 host=localhost'",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 escaped space carrying a fake host=",
      "host=evil.invalid password=x\\ host=localhost",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 keyword glued after a quoted value",
      "password='x'host=evil.invalid",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 hostaddr glued after a quoted value",
      "dbname='app'hostaddr=203.0.113.9 host=localhost",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 service glued after a quoted value",
      "host=localhost dbname='app'service=evil",
      {},
      /quoted or escaped keyword values/,
    ],
    [
      "B4 duplicate host= keyword",
      "host=localhost host=evil.invalid dbname=app",
      {},
      /duplicate keyword parameter 'host'/,
    ],
    // B5: PGHOST/PGHOSTADDR are host lists too; a socket-path first
    // entry must not hide a remote second entry.
    [
      "B5 PGHOST socket-then-remote list",
      "postgres:///app",
      { PGHOST: "/tmp,evil.invalid" },
      /refusing multi-host PGHOST\/PGHOSTADDR/,
    ],
    [
      "B5 PGHOSTADDR socket-then-remote list",
      "dbname=app",
      { PGHOSTADDR: "/tmp,203.0.113.9" },
      /refusing multi-host PGHOST\/PGHOSTADDR/,
    ],
    [
      "B5 PGHOST localhost-then-remote list",
      "postgres:///app",
      { PGHOST: "localhost,evil.invalid" },
      /refusing multi-host PGHOST\/PGHOSTADDR/,
    ],
    // B6: the outright Supabase refusal survives a trailing dot or
    // %2e even under the ci-db nonlocal override.
    [
      "B6 Supabase trailing dot under the override",
      "postgres://postgres@db.x.supabase.co.:5432/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
      /refusing Supabase host 'db\.x\.supabase\.co\.'/,
    ],
    [
      "B6 Supabase %2e under the override",
      "postgres://postgres@db.x.supabase.co%2e:5432/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
      /refusing Supabase host 'db\.x\.supabase\.co\.'/,
    ],
    [
      "B6 keyword Supabase trailing dot under the override",
      "host=db.x.supabase.co. dbname=app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
      /refusing Supabase host 'db\.x\.supabase\.co\.'/,
    ],
    [
      "B6 keyword Supabase %2e under the override",
      "host=db.x.supabase.co%2e dbname=app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
      /refusing Supabase host 'db\.x\.supabase\.co\.'/,
    ],
    [
      "B6 pooler trailing dot under the override",
      "postgres://postgres@aws-0.pooler.supabase.com.:6543/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
      /refusing Supabase host/,
    ],
  ]) {
    it(`refuses ${label}`, () => {
      const { status, output } = runCiDb(url, extraEnv);
      assert.equal(status, 1, output);
      assert.match(output, pattern);
    });
  }

  it("passes the destination to psql as --dbname=, never as a bare argument", () => {
    const { status, output } = runCiDbWithFakePsql(`ERROR: TESTS_PASSED ${pinned}`);
    assert.equal(status, 0, output);
    assert.match(output, /psql-args: --dbname=postgres:\/\/postgres:postgres@localhost/);
    for (const script of ["ci-db.sh", "ci-rollback.sh"]) {
      const body = readFileSync(join(here, script), "utf8");
      assert.doesNotMatch(body, /psql "\$DATABASE_URL"/, script);
      assert.match(body, /psql --dbname="\$DATABASE_URL"/, script);
    }
  });

  it("still accepts a socket-directory URI host through the guard", () => {
    const { status, output } = runCiDbWithFakePsql(
      `ERROR: TESTS_PASSED ${pinned}`,
      "postgres://postgres@%2Ftmp:5432/throwaway",
    );
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
  });

  it("still accepts a non-local throwaway under the explicit override", () => {
    const { status, output } = runCiDbWithFakePsql(
      `ERROR: TESTS_PASSED ${pinned}`,
      "postgres://postgres@db.example.com:5432/throwaway",
      { CI_DB_ALLOW_NONLOCAL: "1" },
    );
    assert.equal(status, 0, output);
    assert.match(output, /all suites passed with pinned counts/);
  });
});

describe("ci-rollback destination guard and rehearsal", () => {
  function runCiRollback(databaseUrl, extraEnv = {}) {
    const result = spawnSync("bash", [join(here, "ci-rollback.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        PGOPTIONS: "",
        PGDATABASE: "",
        ...extraEnv,
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("refuses a Supabase host before rolling anything back", () => {
    const { status, output } = runCiRollback(
      "postgres://postgres:postgres@db.example.supabase.co:5432/postgres",
    );
    assert.equal(status, 1);
    assert.match(output, /ci-rollback: refusing Supabase host/);
  });

  it("refuses a non-local host even with the ci-db override set", () => {
    const { status, output } = runCiRollback(
      "postgres://postgres:postgres@db.example.com:5432/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
    );
    assert.equal(status, 1);
    assert.match(output, /no nonlocal override exists/);
  });

  // F1 lessons, rollback edition: every libpq alternate destination and
  // every keyword normalization trick must refuse, exactly as ci-db.
  for (const [label, url, extraEnv] of [
    ["?host= redirect", "postgres://postgres:postgres@localhost:5432/app?host=evil.invalid", {}],
    [
      "?hostaddr= redirect",
      "postgres://postgres:postgres@localhost:5432/app?hostaddr=203.0.113.9",
      {},
    ],
    [
      "percent-encoded ?%68ost=",
      "postgres://postgres:postgres@localhost:5432/app?%68ost=evil.invalid",
      {},
    ],
    ["keyword HOSTADDR =", "host=localhost HOSTADDR = 203.0.113.9 dbname=app", {}],
    ["keyword SeRvIcE =", "host=localhost SeRvIcE = evil dbname=app", {}],
    ["keyword HoSt = remote", "HoSt = evil.invalid dbname=app", {}],
    ["multi-host authority", "postgres://postgres:postgres@localhost,evil.invalid:5432/app", {}],
    ["non-local PGHOST", "postgres:///app", { PGHOST: "evil.invalid" }],
    [
      "non-local PGHOSTADDR",
      "postgres://postgres:postgres@localhost/app",
      { PGHOSTADDR: "203.0.113.9" },
    ],
    ["PGSERVICE", "postgres://postgres:postgres@localhost/app", { PGSERVICE: "evil" }],
  ]) {
    it(`refuses ${label}`, () => {
      const { status, output } = runCiRollback(url, extraEnv);
      assert.equal(status, 1, output);
      assert.match(output, /ci-rollback: refusing/);
    });
  }

  for (const [label, url, extraEnv] of [
    ["B1 --host= option injection", "--host=evil.invalid", {}],
    ["B1 --dbname= option injection", "--dbname=host=evil.invalid dbname=app", {}],
    ["B2 multi-host with ports", "postgres://postgres@localhost:5432,evil.invalid:5432/app", {}],
    [
      "B3 :// in keyword password hiding host=",
      "password=://localhost/ host=evil.invalid dbname=app",
      {},
    ],
    ["B4 keyword glued after a quoted value", "password='x'host=evil.invalid", {}],
    ["B5 PGHOST socket-then-remote list", "postgres:///app", { PGHOST: "/tmp,evil.invalid" }],
    [
      "B6 Supabase trailing dot even with the ci-db override set",
      "postgres://postgres@db.x.supabase.co.:5432/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
    ],
    [
      "B6 Supabase %2e even with the ci-db override set",
      "postgres://postgres@db.x.supabase.co%2e:5432/app",
      { CI_DB_ALLOW_NONLOCAL: "1" },
    ],
  ]) {
    it(`refuses ${label}`, () => {
      const { status, output } = runCiRollback(url, extraEnv);
      assert.equal(status, 1, output);
      assert.match(output, /ci-rollback: refusing/);
    });
  }

  it("fails closed when psql is missing instead of reporting success", () => {
    const root = fixture({});
    // A PATH with only the coreutils the guard needs, and no psql: the
    // rehearsal must refuse, never skip-and-pass.
    for (const tool of ["dirname", "sed", "tr", "grep"]) {
      symlinkSync(`/usr/bin/${tool}`, join(root, tool));
    }
    const result = spawnSync("/bin/bash", [join(here, "ci-rollback.sh")], {
      encoding: "utf8",
      env: {
        PATH: root,
        DATABASE_URL: "postgres://postgres:postgres@localhost:5432/throwaway",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        PGOPTIONS: "",
        PGDATABASE: "",
      },
    });
    assert.equal(result.status, 1);
    assert.match(`${result.stdout}${result.stderr}`, /psql not found on PATH/);
  });

  // Dynamic proof without a database: a fake psql plays the throwaway
  // Postgres — suites report their pinned marker, rollback guards
  // refuse exactly when their flag is absent, rollback steps emit the
  // marker their file declares, and scalar probes answer the baseline
  // state. The script's own accounting (order, markers, fingerprint,
  // ledger) is what is under test.
  const rollbackFiles = [
    "26_family_portal_200000_rollback.sql",
    "25_pentest5_190000_rollback.sql",
    "24_pentest4_180000_rollback.sql",
    "23_pentest3_170000_rollback.sql",
    "22_wave324160000_rollback.sql",
    "21_advisors150000_rollback.sql",
    "20_reports_privacy_export140000_rollback.sql",
    "19_digit_scripts130000_rollback.sql",
    "18_be_sql_b120000_rollback.sql",
    "17_team150_sql_a_rollback.sql",
    "16_f345_rollback.sql",
    "15_p0p1_rollback.sql",
    "14_server_p1_rollback.sql",
    "13_corrective070000_rollback.sql",
    "12_phase12_rollback.sql",
    "11_phase11_rollback.sql",
    "10c_storage043100_rollback.sql",
    "10b_hardening043000_rollback.sql",
    "10_phase10_rollback.sql",
    "09_phase09_rollback.sql",
    "08_phase08_rollback.sql",
    "07_phase07_rollback.sql",
    "06_phase06_rollback.sql",
  ];
  const fakePsql = `#!/usr/bin/env bash
args="$*"
file=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-f" ]; then file="$arg"; fi
  prev="$arg"
done
case "$args" in
*pg_tables*) echo "10/20/30/40"; exit 0 ;;
*role_table_grants*) echo "0"; exit 0 ;;
*"to_regclass"*) echo "t"; exit 0 ;;
*"to_regprocedure"*) echo "t"; exit 0 ;;
*"storage.buckets"*) echo "0"; exit 0 ;;
*"count(*) from supabase_migrations"*) echo "3"; exit 0 ;;
*tenant_isolation*) echo "ERROR: TESTS_PASSED 7"; exit 1 ;;
esac
case "$file" in
*rollback/*)
  case "$args" in
  *rollback_confirm*) ;;
  *) echo "ERROR: ROLLBACK_NOT_CONFIRMED"; exit 1 ;;
  esac
  case "$file" in
  *25_pentest5_190000*|*24_pentest4_180000*|*23_pentest3_170000*|*22_wave324160000*|*21_advisors150000*|*17_team150_sql_a*|*16_f345*|*18_be_sql_b120000*|*19_digit_scripts130000*|*20_reports_privacy_export140000*)
    case "$args" in
    *rollback_allow_security_regression*) ;;
    *) echo "ERROR: ROLLBACK_REFUSED_SECURITY_REGRESSION"; exit 1 ;;
    esac
    case "$args" in
    *rollback_allow_data_loss*) ;;
    *) echo "ERROR: ROLLBACK_OUT_OF_ORDER"; exit 1 ;;
    esac
    ;;
  *12_phase12*)
    case "$args" in
    *rollback_allow_data_loss*) ;;
    *) echo "ERROR: ROLLBACK_OUT_OF_ORDER"; exit 1 ;;
    esac
    ;;
  esac
  if [ -n "\${FAKE_OMIT_MARKER:-}" ]; then
    case "$file" in *"$FAKE_OMIT_MARKER"*) exit 0 ;; esac
  fi
  grep -oE "ROLLBACK_[A-Z0-9_]+_OK" "$file" | head -n 1
  exit 0
  ;;
esac
exit 0
`;
  function runRehearsal(extraEnv = {}) {
    const files = {
      "bin/psql": fakePsql,
      "scripts/ci-rollback.sh": readFileSync(join(here, "ci-rollback.sh"), "utf8"),
      "scripts/db-guard.sh": readFileSync(join(here, "db-guard.sh"), "utf8"),
      "scripts/db-notice-classifier.sh": readFileSync(
        join(here, "db-notice-classifier.sh"),
        "utf8",
      ),
      "supabase/migrations/20261223233659_phase01_default_privileges.sql": "select 1;\n",
      "supabase/migrations/20261223233700_phase01_core.sql": "select 1;\n",
      "supabase/migrations/20261223233701_phase01_grants.sql": "select 1;\n",
      "supabase/migrations/20261223233800_phase06_db_security.sql": "select 1;\n",
      "supabase/tests/ci_bootstrap.sql": "select 1;\n",
      "supabase/tests/tenant_isolation.sql": "select 1;\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 7\n",
    };
    const markers = {
      "26_family_portal_200000_rollback.sql": "ROLLBACK_FAMILY_PORTAL_200000_OK",
      "25_pentest5_190000_rollback.sql": "ROLLBACK_PENTEST5_190000_OK",
      "24_pentest4_180000_rollback.sql": "ROLLBACK_PENTEST4_180000_OK",
      "23_pentest3_170000_rollback.sql": "ROLLBACK_PENTEST3_170000_OK",
      "22_wave324160000_rollback.sql": "ROLLBACK_WAVE324160000_OK",
      "21_advisors150000_rollback.sql": "ROLLBACK_ADVISORS150000_OK",
      "20_reports_privacy_export140000_rollback.sql": "ROLLBACK_REPORTS140000_OK",
      "19_digit_scripts130000_rollback.sql": "ROLLBACK_DIGITSCRIPTS130000_OK",
      "18_be_sql_b120000_rollback.sql": "ROLLBACK_BE120000_OK",
      "17_team150_sql_a_rollback.sql": "ROLLBACK_TEAM150SQLA110000_OK",
      "16_f345_rollback.sql": "ROLLBACK_F345100000_OK",
      "15_p0p1_rollback.sql": "ROLLBACK_P0P1090000_OK",
      "14_server_p1_rollback.sql": "ROLLBACK_SERVERP1080000_OK",
      "13_corrective070000_rollback.sql": "ROLLBACK_CORRECTIVE070000_OK",
      "12_phase12_rollback.sql": "ROLLBACK_PHASE12_OK",
      "11_phase11_rollback.sql": "ROLLBACK_PHASE11_OK",
      "10c_storage043100_rollback.sql": "ROLLBACK_STORAGE043100_OK",
      "10b_hardening043000_rollback.sql": "ROLLBACK_HARDENING043000_OK",
      "10_phase10_rollback.sql": "ROLLBACK_PHASE10_OK",
      "09_phase09_rollback.sql": "ROLLBACK_PHASE09_OK",
      "08_phase08_rollback.sql": "ROLLBACK_PHASE08_OK",
      "07_phase07_rollback.sql": "ROLLBACK_PHASE07_OK",
      "06_phase06_rollback.sql": "ROLLBACK_PHASE06_OK",
    };
    for (const name of rollbackFiles) {
      files[`supabase/rollback/${name}`] = `select '${markers[name]}' as rollback_marker;\n`;
    }
    const root = fixture(files);
    chmodSync(join(root, "bin/psql"), 0o755);
    const result = spawnSync("bash", [join(root, "scripts/ci-rollback.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        DATABASE_URL: "postgres://postgres:postgres@localhost:5432/throwaway",
        CI_DB_ALLOW_NONLOCAL: "",
        PGHOST: "",
        PGHOSTADDR: "",
        PGSERVICE: "",
        PGOPTIONS: "",
        PGDATABASE: "",
        ...extraEnv,
      },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("rehearses apply -> guards -> reverse rollback -> re-apply to a pass", () => {
    const { status, output } = runRehearsal();
    assert.equal(status, 0, output);
    assert.match(output, /ROLLBACK_REHEARSAL_PASSED/);
    // wave307-E: CI runs the rehearsal right after quality:db on the
    // same throwaway Postgres; it must reset the schemas first or the
    // re-apply half-reverts phase-01 grants and the suites fail.
    assert.match(output, /reset throwaway schemas/);
    assert.match(output, /fingerprint after re-apply equals before rollback/);
  });

  it("test-rollback entry point fails closed without DATABASE_URL", () => {
    const result = spawnSync("bash", [join(here, "test-rollback.sh")], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /DATABASE_URL is required/);
  });

  it("fails when a rollback step omits its OK marker", () => {
    const { status, output } = runRehearsal({ FAKE_OMIT_MARKER: "12_phase12" });
    assert.equal(status, 1, output);
    assert.match(output, /ROLLBACK_REHEARSAL_FAILED/);
    assert.match(output, /exactly one required/);
  });
});

describe("check-build PLUGIN_TIMINGS classification", () => {
  const timings = (rows) =>
    `[PLUGIN_TIMINGS] Your build spent significant time in plugins. Here is a breakdown:\n${rows}\nSee https://rolldown.rs/reference/InputOptions.checks#plugintimings for more details.\n`;

  it("classifies mandatory gate plugins as a performance notice", () => {
    const { notices, problems } = classifyBuildOutput(
      timings(
        "  - tanstack-start-core:import-protection (70%)\n" +
          "  - tanstack-start-core:import-protection-transform-cache (11%)\n" +
          "  - tanstack-router:code-splitter:compile-reference-file (3%)",
      ),
    );
    assert.equal(notices.length, 1);
    assert.deepEqual(problems, []);
  });

  it("rejects a slow plugin outside the allowlist", () => {
    const { problems } = classifyBuildOutput(timings("  - madrasti-api-contract (15%)"));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-allowlisted plugin madrasti-api-contract/);
  });

  it("rejects any other build warning", () => {
    const { problems } = classifyBuildOutput("[INEFFECTIVE_DYNAMIC_IMPORT] chunk warning\n");
    assert.equal(problems.length, 1);
    assert.match(problems[0], /INEFFECTIVE_DYNAMIC_IMPORT/);
  });

  it("classifies the Rolldown 1.5 summary format as a printed notice", () => {
    const { notices, problems } = classifyBuildOutput(
      "[PLUGIN_TIMINGS] JavaScript callbacks ran for 10.2s of the 10.6s build (96%).\n",
    );
    assert.equal(notices.length, 1);
    assert.equal(notices[0][0].share, 96);
    assert.deepEqual(problems, []);
  });

  it("rejects an unknown PLUGIN_TIMINGS format instead of passing it silently", () => {
    const { problems } = classifyBuildOutput("[PLUGIN_TIMINGS] something else entirely\n");
    assert.equal(problems.length, 1);
    assert.match(problems[0], /unclassified PLUGIN_TIMINGS format/);
  });

  const table15 = (rows) =>
    "[PLUGIN_TIMINGS] JavaScript callbacks ran for 16.2s of the 19.2s build (84%).\n\n" +
    "  total  %build  calls    avg    max  callback\n" +
    rows +
    '\nA "-" means calls of that hook overlapped.\n';

  it("enforces the allowlist on the Rolldown 1.5 table format", () => {
    const { notices, problems } = classifyBuildOutput(
      table15(
        "   9.0s     47%     33  273ms   1.3s  plugin tanstack-router:code-splitter:compile-reference-file · transform\n" +
          "   1.0s      5%      1   1.0s   1.0s  plugin @tailwindcss/vite:generate:build · transform\n" +
          "      -       -   9686      -      -  plugin tanstack-start-core:import-protection · resolveId\n",
      ),
    );
    assert.deepEqual(problems, []);
    assert.equal(notices[0].length, 3);
    assert.equal(notices[0][1].name, "@tailwindcss/vite:generate:build");
  });

  it("rejects our own plugin reappearing in the Rolldown 1.5 table", () => {
    const { problems } = classifyBuildOutput(
      table15("   2.0s     11%   2557    1ms    9ms  plugin madrasti-api-contract · load\n"),
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-allowlisted plugin madrasti-api-contract/);
  });

  it("rejects an unknown third-party plugin row in the Rolldown 1.5 table", () => {
    const { problems } = classifyBuildOutput(
      table15("   3.0s     16%    120   25ms   1.0s  plugin some-unknown-plugin · transform\n"),
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-allowlisted plugin some-unknown-plugin/);
  });

  it("fails closed on an unparseable table row without hiding later rows", () => {
    const { problems } = classifyBuildOutput(
      table15(
        "   1.0s      5%      1   1.0s   1.0s  plugin @tailwindcss/vite:generate:build - transform\n" +
          "   2.0s     11%   2557    1ms    9ms  plugin madrasti-api-contract · load\n",
      ),
    );
    assert.equal(problems.length, 2);
    assert.match(problems[0], /unclassified PLUGIN_TIMINGS row/);
    assert.match(problems[1], /non-allowlisted plugin madrasti-api-contract/);
  });

  it("rejects a 1.5 table header with no parseable rows instead of passing the summary", () => {
    const { problems } = classifyBuildOutput(table15(""));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /unclassified PLUGIN_TIMINGS format/);
  });

  it("rejects free-form warnings with no [CODE] marker", () => {
    const { problems } = classifyBuildOutput(
      "Warning: a free-form build warning\n" +
        "(!) Some chunks are larger than 500 kB after minification. Consider:\n",
    );
    assert.equal(problems.length, 2);
    assert.match(problems[0], /free-form build warning/);
    assert.match(problems[1], /larger than 500 kB/);
  });

  it("classifies the upstream codeSplitting debugName notice explicitly", () => {
    const { notices, problems } = classifyBuildOutput(
      "`output.codeSplitting.groups[3].name` is a function. Set `output.codeSplitting.groups[3].debugName` so the bundler timing report can identify this group.\n",
    );
    assert.deepEqual(problems, []);
    assert.equal(notices.length, 1);
  });

  it("classifies known Nitro ℹ notices from real build logs, rejects unknown ones", () => {
    const { notices, problems } = classifyBuildOutput(
      "[nitro] ℹ Using auto generated worker name: tanstack-start-ts\n" +
        "ℹ Generated .output/nitro.json\n" +
        "ℹ Generated .wrangler/deploy/config.json\n",
    );
    assert.deepEqual(problems, []);
    assert.equal(notices.length, 3);
    assert.match(notices[0][0].name, /auto-generated worker name \(tanstack-start-ts\)/);
    const unknown = classifyBuildOutput("[nitro] ℹ Something new upstream wants us to know\n");
    assert.equal(unknown.problems.length, 1);
    assert.match(unknown.problems[0], /unclassified build notice/);
  });

  it("rejects Node-style and symbol-marked warnings with no word boundary", () => {
    const { problems } = classifyBuildOutput(
      "(node:123) DeprecationWarning: an API is deprecated\n" +
        "⚠ Some chunk is larger than expected\n",
    );
    assert.equal(problems.length, 2);
    assert.match(problems[0], /DeprecationWarning/);
    assert.match(problems[1], /larger than expected/);
  });

  it("rejects an unresolved public asset instead of shipping a live 404", () => {
    const { problems } = classifyBuildOutput(
      "/fonts/noto-kufi-arabic-800.woff2 referenced in /fonts/noto-kufi-arabic-800.woff2 didn't resolve at build time, it will remain unchanged to be resolved at runtime\n",
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /unresolved build asset: \/fonts\/noto-kufi-arabic-800\.woff2/);
  });

  it("accepts a build with no notices at all", () => {
    const { notices, problems } = classifyBuildOutput("built in 3s\n");
    assert.deepEqual(notices, []);
    assert.deepEqual(problems, []);
  });
});

describe("audit-deps lockfile parsing", () => {
  it("extracts exact locked versions, scoped and nested", () => {
    const lock = `{
      "packages": {
        "react": ["react@19.3.1", "", {}, "sha512-x"],
        "@scope/pkg": ["@scope/pkg@1.2.3", "", {}, "sha512-y"],
        "parent/react": ["react@18.3.1", "", {}, "sha512-z"],
        "react-again": ["react@19.3.1", "", {}, "sha512-x"]
      }
    }`;
    assert.deepEqual(lockedPackages(lock), [
      { name: "@scope/pkg", version: "1.2.3" },
      { name: "react", version: "18.3.1" },
      { name: "react", version: "19.3.1" },
    ]);
  });
});

describe("pre-commit hook and CI pins (secret-scan stage 1)", () => {
  const hook = join(here, "pre-commit");

  function gitRepo(files) {
    const root = fixture(files);
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git(["init", "--quiet"]).status, 0);
    assert.equal(git(["add", "--all"]).status, 0);
    return root;
  }

  function runHook(cwd, env) {
    const result = spawnSync("bash", [hook], {
      cwd,
      encoding: "utf8",
      env: env ? { ...process.env, ...env } : process.env,
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it("rejects staging a root .env file", () => {
    const root = gitRepo({ ".env": "EXAMPLE_NAME=placeholder\n" });
    const { status, output } = runHook(root);
    assert.notEqual(status, 0);
    assert.match(output, /refusing to commit '\.env'/);
  });

  it("rejects staging nested .env variants and .envrc", () => {
    for (const path of ["expo/.env.local", "config/.env.production", ".envrc"]) {
      const root = gitRepo({ [path]: "EXAMPLE_NAME=placeholder\n" });
      const { status, output } = runHook(root);
      assert.notEqual(status, 0, `${path} must be rejected`);
      assert.match(output, /refusing to commit/);
    }
  });

  it("allows .env.example files and ordinary staged files", () => {
    const root = gitRepo({
      ".env.example": "EXAMPLE_NAME=\n",
      "expo/.env.example": "EXAMPLE_NAME=\n",
      "src/app.ts": "export const app = true;\n",
    });
    const { status, output } = runHook(root);
    assert.equal(status, 0, output);
  });

  it("fails closed outside a git repository", () => {
    const root = fixture({ "lonely.txt": "no repository here\n" });
    const { status } = runHook(root);
    assert.notEqual(status, 0);
  });

  it("rejects case variants and *.env names, allows *.env.example", () => {
    for (const path of [".ENV", ".Env.local", "prod.env", "config/secrets.env.local"]) {
      const root = gitRepo({ [path]: "EXAMPLE_NAME=placeholder\n" });
      const { status, output } = runHook(root);
      assert.notEqual(status, 0, `${path} must be rejected`);
      assert.match(output, /refusing to commit/);
    }
    const root = gitRepo({ "prod.env.example": "EXAMPLE_NAME=\n" });
    assert.equal(runHook(root).status, 0);
  });

  it("allows a staged .env deletion but rejects renaming an example to .env", () => {
    const root = fixture({ ".env.example": "EXAMPLE_NAME=\n", "keep.txt": "x\n" });
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git(["init", "--quiet"]).status, 0);
    git(["config", "user.email", "t@example.invalid"]);
    git(["config", "user.name", "t"]);
    assert.equal(git(["add", "--all"]).status, 0);
    assert.equal(git(["commit", "--quiet", "-m", "base"]).status, 0);
    assert.equal(git(["mv", ".env.example", ".env"]).status, 0);
    assert.notEqual(runHook(root).status, 0, "rename to .env must be rejected");
    assert.equal(git(["reset", "--quiet", "--hard", "HEAD"]).status, 0);
    writeFileSync(join(root, ".env"), "EXAMPLE_NAME=placeholder\n");
    assert.equal(git(["add", "--force", ".env"]).status, 0);
    assert.equal(git(["commit", "--quiet", "-m", "track env"]).status, 0);
    assert.equal(git(["rm", "--quiet", ".env"]).status, 0);
    assert.equal(runHook(root).status, 0, "staged deletion is the cleanup path");
  });

  it("fails closed when git cannot list the staged files", () => {
    const root = gitRepo({ "ok.txt": "hello\n" });
    const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    assert.ok(realGit, "git must be on PATH for this fixture");
    const stubDir = join(root, "stubbin");
    mkdirSync(stubDir, { recursive: true });
    const stub = join(stubDir, "git");
    writeFileSync(
      stub,
      `#!/usr/bin/env bash\nif [ "$1" = "diff" ]; then echo "simulated diff failure" >&2; exit 42; fi\nexec "${realGit}" "$@"\n`,
    );
    chmodSync(stub, 0o755);
    const { status, output } = runHook(root, { PATH: `${stubDir}:${process.env.PATH}` });
    assert.notEqual(status, 0, "a swallowed git diff failure must not wave the commit through");
    assert.match(output, /fail closed/);
  });

  it("rejects a value inside .env.example and expo/.env.example (names only)", () => {
    for (const path of [".env.example", "expo/.env.example", "foo/.env.example"]) {
      const root = gitRepo({ [path]: "# names only\nFAKE_KEY=dummy-value\n" });
      const { status, output } = runHook(root);
      assert.notEqual(status, 0, `${path} with a value must be rejected`);
      assert.match(output, /names with empty values only/);
      assert.doesNotMatch(output, /dummy-value/, "the value itself must never print");
    }
    const clean = gitRepo({
      ".env.example": "# comment\n\nEXAMPLE_NAME=\n  # indented comment\nexport OTHER_NAME=\n",
      "expo/.env.example": "EXPO_PUBLIC_EXAMPLE=\n",
    });
    assert.equal(runHook(clean).status, 0);
    // The staged blob is checked, not the worktree: a value staged
    // then cleaned in the worktree still refuses, and the reverse
    // (clean staged, dirty worktree) passes.
    const root = gitRepo({ ".env.example": "FAKE_KEY=dummy-value\n" });
    writeFileSync(join(root, ".env.example"), "FAKE_KEY=\n");
    assert.notEqual(runHook(root).status, 0, "staged value must refuse despite clean worktree");
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git(["add", ".env.example"]).status, 0);
    writeFileSync(join(root, ".env.example"), "FAKE_KEY=dummy-value\n");
    assert.equal(runHook(root).status, 0, "clean staged blob passes despite dirty worktree");
  });

  it("rejects a secret-like value hiding in a *.env.example comment", () => {
    // Comments used to pass unchecked, so a value pasted into one
    // depended entirely on gitleaks being installed. Dummy values
    // are assembled, never written as token-shaped literals.
    const dummies = [
      "# FAKE_KEY=dummy-value\nEXAMPLE_NAME=\n",
      `  # token: ${"d".repeat(16)}\nEXAMPLE_NAME=\n`,
      `# see https://user:${"p".repeat(12)}@example.invalid/\nEXAMPLE_NAME=\n`,
      `# ${"sbp" + "_"}${"x".repeat(20)}\nEXAMPLE_NAME=\n`,
      `# ${"x".repeat(40)}\nEXAMPLE_NAME=\n`,
    ];
    for (const path of [".env.example", "expo/.env.example"]) {
      for (const body of dummies) {
        const root = gitRepo({ [path]: body });
        const { status, output } = runHook(root);
        assert.notEqual(status, 0, `${path} comment value must be rejected`);
        assert.match(output, /comments hold guidance only/);
        assert.doesNotMatch(output, /dummy-value|xxxx|pppp|dddd/, "the value must never print");
      }
    }
    // Ordinary guidance still passes: prose naming secret keys with
    // no value, file paths, and the repository's own example files
    // staged exactly as they stand.
    const clean = gitRepo({
      ".env.example":
        "# A secret/service-role key must never appear here.\n" +
        "# See src/lib/captcha.ts and expo/lib/madrasti/captcha.ts.\nEXAMPLE_NAME=\n",
      "expo/.env.example": readFileSync(join(here, "..", "expo", ".env.example"), "utf8"),
      "web/.env.example": readFileSync(join(here, "..", ".env.example"), "utf8"),
    });
    assert.equal(runHook(clean).status, 0);
  });

  it("rejects a typechange turning a tracked .env symlink into a file", () => {
    const root = fixture({ "target.txt": "x\n" });
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(git(["init", "--quiet"]).status, 0);
    git(["config", "user.email", "t@example.invalid"]);
    git(["config", "user.name", "t"]);
    symlinkSync("target.txt", join(root, ".env"));
    assert.equal(git(["add", "--all"]).status, 0);
    assert.equal(git(["commit", "--quiet", "-m", "base"]).status, 0);
    rmSync(join(root, ".env"));
    writeFileSync(join(root, ".env"), "EXAMPLE_NAME=placeholder\n");
    assert.equal(git(["add", ".env"]).status, 0);
    const status = git(["status", "--porcelain"]).stdout;
    assert.match(status, /^T {2}\.env/m, `expected a typechange, got: ${status}`);
    assert.notEqual(runHook(root).status, 0, "typechanged .env must be rejected");
  });

  it("invokes gitleaks staged and redacted, and propagates its verdict", () => {
    const root = gitRepo({ "ok.txt": "hello\n", ".github/gitleaks.toml": 'title = "t"\n' });
    const stubDir = join(root, "stubbin");
    mkdirSync(stubDir, { recursive: true });
    const argsFile = join(root, "gitleaks-args.txt");
    const stub = join(stubDir, "gitleaks");
    writeFileSync(
      stub,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${argsFile}"\nexit "\${FAKE_GITLEAKS_EXIT:-0}"\n`,
    );
    chmodSync(stub, 0o755);
    const env = { PATH: `${stubDir}:${process.env.PATH}` };
    assert.equal(runHook(root, env).status, 0);
    const args = readFileSync(argsFile, "utf8").split("\n");
    for (const flag of ["git", "--pre-commit", "--staged", "--redact", "--exit-code", "1"]) {
      assert.ok(args.includes(flag), `gitleaks must be invoked with ${flag}`);
    }
    assert.ok(
      args.some((arg) => arg.endsWith(join(".github", "gitleaks.toml"))),
      "gitleaks must use the repository allowlist config",
    );
    assert.notEqual(
      runHook(root, { ...env, FAKE_GITLEAKS_EXIT: "1" }).status,
      0,
      "a gitleaks finding must refuse the commit",
    );
  });

  it("pins every workflow action to a full SHA with a version comment", () => {
    const ci = readFileSync(join(here, "..", ".github", "workflows", "ci.yml"), "utf8");
    const uses = ci.match(/^\s*- uses: .+$/gm) ?? [];
    assert.ok(uses.length >= 5, "expected checkout/setup-bun uses lines");
    for (const line of uses) {
      assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line);
    }
    assert.doesNotMatch(ci, /ubuntu-latest/);
    assert.equal(ci.match(/runs-on: ubuntu-24\.04/g)?.length, 3);
    assert.equal(ci.match(/bun-version: "1\.4\.4"/g)?.length, 2);
    assert.match(ci, /image: postgres:17\.12@sha256:[0-9a-f]{64}/);
    assert.doesNotMatch(ci, /pull_request_target/);
    // No job pushes back: the checkout token is never persisted, and
    // only superseded PR runs are cancelled — a main push must always
    // reach a completed verdict.
    assert.equal(ci.match(/persist-credentials: false/g)?.length, 3);
    assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    assert.match(ci, /permissions:\n {2}contents: read/);
    assert.doesNotMatch(ci, /continue-on-error/);
    // Executable lines only (comments stripped): a flag surviving
    // only in a comment must not satisfy the guard.
    const exec = ci
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    assert.equal(exec.match(/persist-credentials: false/g)?.length, 3);
    assert.match(exec, /^permissions:\n {2}contents: read$/m);
    assert.doesNotMatch(exec, /^ {2}contents: write/m);
    // Per-job concurrency: quality/db cancel superseded PR runs
    // only; secret-scan is unique per commit and never cancels, so
    // no queued push batch can be dropped unscanned.
    assert.match(exec, /group: ci-quality-\$\{\{ github\.ref \}\}/);
    assert.match(exec, /group: ci-db-\$\{\{ github\.ref \}\}/);
    assert.match(exec, /group: secret-scan-\$\{\{ github\.ref \}\}-\$\{\{ github\.sha \}\}/);
    assert.equal(
      exec.match(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/g)?.length,
      2,
    );
    assert.equal(exec.match(/cancel-in-progress: false/g)?.length, 1);
    assert.doesNotMatch(exec, /cancel-in-progress: true/);
  });

  it("keeps secret-scan stage 1 scoped, redacted and fail-closed", () => {
    const ci = readFileSync(join(here, "..", ".github", "workflows", "ci.yml"), "utf8");
    // Executable lines only: flags left behind in comments prove
    // nothing about what CI would run.
    const exec = ci
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    assert.match(exec, /^ {2}secret-scan:$/m);
    assert.match(exec, /GITLEAKS_VERSION: "\d+\.\d+\.\d+"/);
    assert.match(exec, /GITLEAKS_SHA256: "[0-9a-f]{64}"/);
    assert.match(exec, /sha256sum --check --strict/);
    assert.match(exec, /--redact/);
    assert.match(exec, /--exit-code 1/);
    assert.match(exec, /--log-opts="\$\{range\}"/);
    assert.match(exec, /--config \.github\/gitleaks\.toml/);
    assert.match(exec, /fetch-depth: 0/);
    // Range guards, executable: malformed SHA, the all-zero SHA of a
    // first/force push, absent base, empty range, unsupported event.
    assert.match(exec, /\^\[0-9a-f\]\{40\}\$/);
    assert.match(exec, /"0{40}"/);
    assert.match(exec, /git cat-file -e/);
    assert.match(exec, /empty commit range/);
    assert.match(exec, /unsupported event/);
    assert.match(exec, /base\.\.\$\{head\}|range="\$\{base\}\.\.\$\{head\}"/);
    const dependabot = readFileSync(join(here, "..", ".github", "dependabot.yml"), "utf8");
    assert.match(dependabot, /package-ecosystem: "github-actions"/);
    assert.match(dependabot, /interval: "weekly"/);
    // Package updates cover both Bun lockfiles with a cooldown at
    // least as strict as the 24h install guard.
    assert.equal(dependabot.match(/package-ecosystem: "bun"/g)?.length, 2);
    assert.match(dependabot, /directory: "\/expo"/);
    assert.equal(dependabot.match(/default-days: 7/g)?.length, 3);
    // The audit is a quality step, installs carry the 24h guard
    // explicitly (root bunfig does not cover --cwd expo), web install
    // scripts are off, dev tools are exact-pinned, and Nitro's beta
    // is an exact pin, never a floating range.
    const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
    assert.match(pkg.scripts.quality, /bun run audit$/);
    assert.equal(
      pkg.scripts["test:expo"],
      "node scripts/assemble-fonts.mjs && cd expo && bun test",
    );
    assert.deepEqual(pkg.trustedDependencies, []);
    assert.equal(pkg.packageManager, "bun@1.4.4");
    for (const [name, spec] of Object.entries(pkg.devDependencies))
      assert.doesNotMatch(spec, /^[\^~>=<*]/, `${name} dev tool must be exact-pinned`);
    assert.match(pkg.devDependencies.nitro, /^3\.0\.\d+-beta$/);
    for (const spec of Object.values(pkg.overrides))
      assert.doesNotMatch(spec, /^>=\S+$/, "overrides must be exact or bounded above");
    assert.equal(
      exec.match(/--minimum-release-age=86400/g)?.length,
      2,
      "both CI installs carry the 24h guard",
    );
    assert.match(exec, /bun install --frozen-lockfile --ignore-scripts/);
    const bunfig = readFileSync(join(here, "..", "bunfig.toml"), "utf8");
    assert.match(bunfig, /minimumReleaseAge = 86400/);
    const gitleaks = readFileSync(join(here, "..", ".github", "gitleaks.toml"), "utf8");
    const gitleaksExec = gitleaks
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    assert.match(gitleaksExec, /useDefault = true/);
    assert.match(gitleaksExec, /regexTarget = "line"/);
    // No path exemption anywhere: .env.example files scan like
    // everything else, and paths + condition = "AND" was probed to
    // exempt the whole file in the pinned gitleaks, so the two
    // disposable CI Postgres lines are allowlisted by anchored
    // whole-line regex alone — both ends, exactly two regexes.
    assert.doesNotMatch(gitleaksExec, /^\s*paths\s*=/m);
    assert.doesNotMatch(gitleaksExec, /condition\s*=/);
    const regexes = [...gitleaksExec.matchAll(/'''(.+?)'''/g)].map((match) => match[1]);
    assert.equal(regexes.length, 2, "exactly the two CI Postgres lines are allowlisted");
    for (const regex of regexes) {
      assert.ok(regex.startsWith("^"), `allowlist regex must anchor at line start: ${regex}`);
      assert.ok(regex.endsWith("$"), `allowlist regex must anchor at line end: ${regex}`);
    }
    assert.match(regexes[0], /POSTGRES_PASSWORD:/);
    assert.match(regexes[1], /DATABASE_URL:/);
  });
});

describe("qa-cleanup guards", () => {
  const orgA = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "QA300-A",
    slug: "qa300-a",
  };
  const orgB = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    name: "QA300-B",
    slug: "qa300-b",
  };
  const userA = {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    email: "qa300-owner-a@example.invalid",
  };
  const manifest = { organizations: [orgA, orgB], authUsers: [userA] };

  it("accepts a QA300- seed manifest", () => {
    assert.deepEqual(validateManifest(manifest), []);
  });

  it("refuses an organization without the QA300- name prefix", () => {
    const errors = validateManifest({
      organizations: [{ ...orgA, name: "Real School" }],
      authUsers: [],
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /must start with QA300-.*refusing non-QA organization/);
  });

  it("refuses an organization without the qa300- slug prefix", () => {
    const errors = validateManifest({
      organizations: [{ ...orgA, slug: "real-school" }],
      authUsers: [],
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /slug must start with qa300-/);
  });

  it("refuses an auth account without the qa300- email prefix", () => {
    const errors = validateManifest({
      organizations: [orgA],
      authUsers: [{ ...userA, email: "owner@example.invalid" }],
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /email local part must start with qa300-/);
  });

  it("refuses duplicate ids, non-uuid ids and over-cap manifests", () => {
    assert.match(
      validateManifest({ organizations: [orgA, orgA], authUsers: [] }).join("\n"),
      /duplicate id in manifest/,
    );
    assert.match(
      validateManifest({
        organizations: [{ ...orgA, id: "not-a-uuid" }],
        authUsers: [],
      }).join("\n"),
      /not a lowercase uuid/,
    );
    const many = Array.from({ length: 5 }, (_, i) => ({
      id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${i}`,
      name: `QA300-${i}`,
      slug: `qa300-${i}`,
    }));
    assert.match(validateManifest({ organizations: many, authUsers: [] }).join("\n"), /cap is 4/);
  });

  it("defaults to dry-run: no apply flag means no deletion path", () => {
    const { args, errors } = parseArgs(["--manifest", "seed.json"]);
    assert.deepEqual(errors, []);
    const plan = planCleanup(manifest, args, {});
    assert.equal(plan.mode, "dry-run");
    assert.deepEqual(plan.errors, []);
    assert.match(plan.token, /^QA300-DELETE-2-ORGS-1-USERS-[0-9a-f]{12}$/);
  });

  it("refuses confirmation flags without --apply as ambiguous", () => {
    const token = confirmationToken(manifest);
    const { args } = parseArgs(["--manifest", "seed.json", "--confirm", token]);
    const plan = planCleanup(manifest, args, { QA_CLEANUP_AUTHORIZED: "yes" });
    assert.equal(plan.mode, "refused");
    assert.match(plan.errors.join("\n"), /without --apply/);
  });

  it("refuses apply without the environment authorization", () => {
    const token = confirmationToken(manifest);
    const { args } = parseArgs([
      "--manifest",
      "seed.json",
      "--apply",
      "--confirm",
      token,
      "--confirm-again",
      token,
    ]);
    const plan = planCleanup(manifest, args, {});
    assert.equal(plan.mode, "refused");
    assert.match(plan.errors.join("\n"), /QA_CLEANUP_AUTHORIZED=yes/);
  });

  it("refuses apply with a single or mismatched confirmation", () => {
    const token = confirmationToken(manifest);
    const single = parseArgs(["--manifest", "seed.json", "--apply", "--confirm", token]).args;
    const singlePlan = planCleanup(manifest, single, { QA_CLEANUP_AUTHORIZED: "yes" });
    assert.equal(singlePlan.mode, "refused");
    assert.match(singlePlan.errors.join("\n"), /--confirm-again does not match/);

    const wrong = parseArgs([
      "--manifest",
      "seed.json",
      "--apply",
      "--confirm",
      token,
      "--confirm-again",
      "QA300-DELETE-2-ORGS-1-USERS-000000000000",
    ]).args;
    const wrongPlan = planCleanup(manifest, wrong, { QA_CLEANUP_AUTHORIZED: "yes" });
    assert.equal(wrongPlan.mode, "refused");
    assert.match(wrongPlan.errors.join("\n"), /--confirm-again does not match/);
  });

  it("allows apply only with authorization and the exact token twice", () => {
    const token = confirmationToken(manifest);
    const { args } = parseArgs([
      "--manifest",
      "seed.json",
      "--apply",
      "--confirm",
      token,
      "--confirm-again",
      token,
    ]);
    const plan = planCleanup(manifest, args, { QA_CLEANUP_AUTHORIZED: "yes" });
    assert.equal(plan.mode, "apply");
    assert.deepEqual(plan.errors, []);
  });

  it("binds the token to the manifest: editing the seed invalidates it", () => {
    const edited = {
      organizations: [orgA, { ...orgB, name: "QA300-B2" }],
      authUsers: [userA],
    };
    assert.notEqual(confirmationToken(edited), confirmationToken(manifest));
    const { args } = parseArgs([
      "--manifest",
      "seed.json",
      "--apply",
      "--confirm",
      confirmationToken(manifest),
      "--confirm-again",
      confirmationToken(manifest),
    ]);
    const plan = planCleanup(edited, args, { QA_CLEANUP_AUTHORIZED: "yes" });
    assert.equal(plan.mode, "refused");
  });

  it("commits no project ref; the expected ref comes from operator env", () => {
    // Owner order 2026-12-28: the live ref must not appear in the
    // tree. Both guards read it from the environment and fail closed.
    for (const rel of [
      ["..", "src", "integrations", "supabase", "project-guard.ts"],
      ["..", "expo", "integrations", "supabase", "project-guard.ts"],
      ["qa-cleanup.mjs"],
      ["..", "supabase", "config.toml"],
    ]) {
      const body = readFileSync(join(here, ...rel), "utf8");
      assert.doesNotMatch(body, /["'][a-z0-9]{20}["']/, rel.join("/"));
    }
    assert.equal(
      resolveExpectedProjectRef({ SUPABASE_PROJECT_REF: "aaaaaaaaaaaaaaaaaaaa" }),
      "aaaaaaaaaaaaaaaaaaaa",
    );
    assert.equal(resolveExpectedProjectRef({}), null);
    assert.equal(resolveExpectedProjectRef({ SUPABASE_PROJECT_REF: "nope" }), null);
    assert.equal(resolveExpectedProjectRef(undefined), null);
  });

  it("reads the service credential only from the operator environment", () => {
    const body = readFileSync(join(here, "qa-cleanup.mjs"), "utf8");
    assert.match(body, /process\.env\["SUPABASE_SERVICE_ROLE_KEY"\]/);
    assert.doesNotMatch(body, /sb_secret_[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{20,}/);
  });

  it("CLI refuses a non-QA manifest before any network or credential use", () => {
    const root = fixture({
      "seed.json": JSON.stringify({
        organizations: [{ ...orgA, name: "Real School" }],
        authUsers: [],
      }),
    });
    const result = spawnSync(
      process.execPath,
      [join(here, "qa-cleanup.mjs"), "--manifest", join(root, "seed.json")],
      {
        encoding: "utf8",
        env: { ...process.env, SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
      },
    );
    assert.equal(result.status, 2);
    assert.match(`${result.stdout}${result.stderr}`, /refusing non-QA organization/);
  });

  it("CLI dry-run without operator credentials fails closed, deleting nothing", () => {
    const root = fixture({ "seed.json": JSON.stringify(manifest) });
    const result = spawnSync(
      process.execPath,
      [join(here, "qa-cleanup.mjs"), "--manifest", join(root, "seed.json")],
      {
        encoding: "utf8",
        env: { ...process.env, SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
      },
    );
    assert.equal(result.status, 2);
    assert.match(`${result.stdout}${result.stderr}`, /must be set in the operator environment/);
  });

  it("sees pending invites: invite_email must be a manifest account", () => {
    const row = (overrides) => ({
      organization_id: orgA.id,
      user_id: null,
      invite_email: userA.email,
      status: "invited",
      ...overrides,
    });
    // Pending invite for a manifest account: contained.
    assert.deepEqual(membershipDeviations([row({})], manifest), []);
    // Active manifest member with matching invite_email: contained.
    assert.deepEqual(
      membershipDeviations([row({ user_id: userA.id, status: "active" })], manifest),
      [],
    );
    // Pending invite to a real person (user_id null): the cascade
    // would delete it silently, so it is a deviation, and the
    // address itself is never echoed.
    const realInvite = membershipDeviations(
      [row({ invite_email: "real.person@example.com" })],
      manifest,
    );
    assert.equal(realInvite.length, 1);
    assert.match(realInvite[0], /invite_email.*not a manifest account/);
    assert.doesNotMatch(realInvite.join("\n"), /real\.person/);
    // Unrecorded qa300- invite is still outside the seed record.
    assert.equal(
      membershipDeviations([row({ invite_email: "qa300-ghost@example.invalid" })], manifest).length,
      1,
    );
    // Manifest user linked under a different invite_email, and a
    // non-manifest user, both deviate.
    assert.match(
      membershipDeviations(
        [row({ user_id: userA.id, invite_email: "qa300-other@example.invalid" })],
        manifest,
      ).join("\n"),
      /different invite_email/,
    );
    assert.match(
      membershipDeviations(
        [row({ user_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" })],
        manifest,
      ).join("\n"),
      /non-manifest user/,
    );
  });

  it("paginates REST lists to the exact total, past short server pages", async () => {
    const all = [1, 2, 3, 4, 5];
    // Server caps pages at 2 rows although 1000 were requested:
    // stopping at the first short page would truncate to 2.
    const capped = async (offset) => ({ rows: all.slice(offset, offset + 2), total: all.length });
    assert.deepEqual(await collectPages(capped, 1000), all);
    assert.deepEqual(await collectPages(async () => ({ rows: [], total: 0 })), []);
    await assert.rejects(
      collectPages(async (offset) => ({ rows: offset === 0 ? [1] : [], total: 3 })),
      /empty page before its exact total/,
    );
    let calls = 0;
    await assert.rejects(
      collectPages(async () => ({ rows: [1], total: (calls += 1) === 1 ? 5 : 6 })),
      /row count changed while paging/,
    );
    await assert.rejects(
      collectPages(async () => ({ rows: [1], total: 100001 })),
      /exceeds the scan cap/,
    );
  });

  it("pins the destination: bare https origin, no non-default port", () => {
    // Fabricated expected ref, as the operator env would supply it.
    const expected = "aaaaaaaaaaaaaaaaaaaa";
    const pinned = `https://${expected}.supabase.co`;
    assert.equal(validateDestination(pinned, expected), null);
    assert.equal(validateDestination(`${pinned}:443`, expected), null);
    assert.match(validateDestination(`${pinned}:8443`, expected), /bare https origin/);
    assert.match(validateDestination(`http://${expected}.supabase.co`, expected), /bare https/);
    assert.match(validateDestination(`${pinned}/rest/v1`, expected), /bare https origin/);
    assert.match(
      validateDestination("https://bbbbbbbbbbbbbbbbbbbb.supabase.co", expected),
      /does not point at the expected/,
    );
    // Missing expected ref fails closed before any destination trust.
    assert.match(validateDestination(pinned, undefined), /SUPABASE_PROJECT_REF must be set/);
    assert.match(validateDestination("not a url", expected), /not a valid URL/);
  });

  it("refuses redirects and re-verifies containment before the cascade", () => {
    const body = readFileSync(join(here, "qa-cleanup.mjs"), "utf8");
    // request(), requestAll() and countRows() all refuse redirects,
    // so the apikey header cannot leak cross-origin.
    assert.ok((body.match(/redirect: "error"/g) ?? []).length >= 3);
    // The containment queries run at verification and again
    // immediately before the organization delete (TOCTOU recheck).
    assert.ok((body.match(/membershipContainmentDeviations\(\)/g) ?? []).length >= 2);
    assert.match(body, /containment changed before organization delete/);
    // Organization-less activity is counted before and after, and a
    // non-zero after-count fails the zero-residue claim.
    assert.ok((body.match(/activityLogsWithoutOrganization/g) ?? []).length >= 3);
    assert.match(body, /organization-less activity rows remain/);
    // Every REST list read is paginated; no bare list request remains.
    assert.doesNotMatch(
      body,
      /await request\(\s*`\/rest\/v1\/(organizations|organization_memberships|user_roles)\?select=/,
    );
  });

  it("never echoes manifest values in validation or CLI errors", () => {
    const errors = validateManifest({
      organizations: [{ ...orgA, name: "FAKESECRETVALUE123" }],
      authUsers: [{ ...userA, email: "qa300-@example.invalid" }],
    });
    assert.doesNotMatch(errors.join("\n"), /FAKESECRETVALUE123/);
    for (const email of ["qa300-x@@example.invalid", "qa300-x@example.invalid ", "qa300-@x.io"]) {
      assert.equal(
        validateManifest({ organizations: [orgA], authUsers: [{ ...userA, email }] }).length,
        1,
        email,
      );
    }
    const root = fixture({ "seed.json": '{"organizations": "FAKESECRETVALUE123' });
    const result = spawnSync(
      process.execPath,
      [join(here, "qa-cleanup.mjs"), "--manifest", join(root, "seed.json")],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 2);
    assert.match(`${result.stdout}${result.stderr}`, /cannot read manifest: invalid JSON/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /FAKESECRETVALUE123/);
  });

  it("refuses duplicate flags, unknown values and --help masking errors", () => {
    assert.match(
      parseArgs(["--manifest", "a.json", "--manifest", "b.json"]).errors.join("\n"),
      /duplicate argument: --manifest/,
    );
    const unknown = parseArgs(["--manifest", "a.json", "FAKESECRETVALUE123"]).errors.join("\n");
    assert.match(unknown, /unknown argument \(value not echoed\)/);
    assert.doesNotMatch(unknown, /FAKESECRETVALUE123/);
    const help = spawnSync(process.execPath, [join(here, "qa-cleanup.mjs"), "--help", "--bogus"], {
      encoding: "utf8",
    });
    assert.equal(help.status, 2);
  });
});

describe("qa-seed contract", () => {
  const template = JSON.parse(readFileSync(join(here, "qa-seed.template.json"), "utf8"));
  const clone = () => JSON.parse(JSON.stringify(template));
  const recorded = () => {
    const manifest = clone();
    let n = 0;
    const uuid = () => `123e4567-e89b-42d3-a456-${String((n += 1)).padStart(12, "0")}`;
    for (const org of manifest.organizations) org.id = uuid();
    for (const user of manifest.authUsers) user.id = uuid();
    return manifest;
  };

  it("accepts the shipped template in plan phase with countable totals", () => {
    assert.deepEqual(validateSeedManifest(template, "plan"), []);
    assert.deepEqual(seedSummary(template), {
      schema: "qa300-seed/v1",
      seedKey: "QA300-SEED-001",
      organizations: 2,
      branches: 4,
      identities: 14,
      authUsers: 12,
      roles: 9,
      students: 60,
      invoices: 20,
      logoObjects: 2,
    });
  });

  it("covers exactly the nine roles across the 14 identities", () => {
    assert.equal(ORG_ROLES.length + 1, 9);
    const roles = new Set(template.identities.map((identity) => identity.role));
    for (const role of [...ORG_ROLES, PLATFORM_ROLE]) assert.ok(roles.has(role), role);
    assert.equal(template.identities.length, 14);
    assert.equal(template.authUsers.length, 12);
  });

  it("refuses the dummy template as a recorded manifest", () => {
    const errors = validateSeedManifest(template, "recorded");
    assert.equal(errors.length, 14);
    assert.match(errors[0], /recorded lowercase uuid/);
  });

  it("accepts a recorded manifest and cleanup reads the same file", () => {
    const manifest = recorded();
    assert.deepEqual(validateSeedManifest(manifest, "recorded"), []);
    assert.deepEqual(validateManifest(manifest), []);
  });

  it("refuses naming-contract deviations", () => {
    const cases = [
      [(m) => (m.organizations[0].name = "Real School"), /name must start with QA300-/],
      [(m) => (m.organizations[0].slug = "real-school"), /slug must be qa300-org-a/],
      [(m) => (m.organizations[1].branches[0].name = "Branch"), /branches\[0\]\.name/],
      [(m) => (m.organizations[0].dataMarker = "QA300-B"), /dataMarker must be QA300-A/],
      [
        (m) => (m.authUsers[0].email = "owner@example.com"),
        /email must be qa300-owner-a@example\.invalid/,
      ],
      [(m) => (m.seedKey = "SEED-1"), /seedKey must look like QA300-SEED-001/],
    ];
    for (const [mutate, pattern] of cases) {
      const manifest = clone();
      mutate(manifest);
      assert.match(validateSeedManifest(manifest, "plan").join("\n"), pattern);
    }
  });

  it("refuses identity drift: missing role, wrong scope, recorded Admin", () => {
    const missing = clone();
    missing.identities = missing.identities.slice(0, 13);
    assert.match(validateSeedManifest(missing, "plan").join("\n"), /exactly 14 entries/);

    const rescoped = clone();
    rescoped.identities[7].branchKey = "QA300-BRANCH-A1";
    assert.match(
      validateSeedManifest(rescoped, "plan").join("\n"),
      /identities\[7\]\.branchKey must be "QA300-BRANCH-A2"/,
    );

    const adminRecorded = clone();
    adminRecorded.identities[0].authUserKey = "QA300-USER-OWNER-A";
    assert.match(
      validateSeedManifest(adminRecorded, "plan").join("\n"),
      /identities\[0\]\.authUserKey must be null/,
    );
  });

  it("refuses a plan that cannot hold the seed, by the numbers", () => {
    const starter = clone();
    starter.organizations[0].plan = "starter";
    assert.match(
      validateSeedManifest(starter, "plan").join("\n"),
      /plan starter allows 1 branches but the seed needs 2 \(LIMIT_BRANCHES_REACHED\)/,
    );
    const enterprise = clone();
    enterprise.organizations.forEach((org) => (org.plan = "enterprise"));
    assert.deepEqual(validateSeedManifest(enterprise, "plan"), []);
    const unknown = clone();
    unknown.organizations[0].plan = "free";
    assert.match(validateSeedManifest(unknown, "plan").join("\n"), /plan must be one of/);
  });

  it("refuses seed-count drift", () => {
    const manifest = clone();
    manifest.organizations[1].counts.students = 31;
    assert.match(
      validateSeedManifest(manifest, "plan").join("\n"),
      /counts\.students must be exactly 30 \(got 31\)/,
    );
  });

  it("refuses secret fields, secret values and unknown fields", () => {
    const withPassword = clone();
    withPassword.authUsers[0].password = "hunter2";
    assert.match(
      validateSeedManifest(withPassword, "plan").join("\n"),
      /secret-bearing fields are forbidden/,
    );
    const withSecret = clone();
    withSecret.organizations[0].name = "QA300-sb_secret_abcdef";
    assert.match(validateSeedManifest(withSecret, "plan").join("\n"), /looks like a secret/);
    const withExtra = clone();
    withExtra.notes = "extra";
    assert.match(validateSeedManifest(withExtra, "plan").join("\n"), /unknown field/);
  });

  it("refuses duplicate and dummy recorded ids", () => {
    const duplicate = recorded();
    duplicate.authUsers[0].id = duplicate.organizations[0].id;
    assert.match(
      validateSeedManifest(duplicate, "recorded").join("\n"),
      /duplicates another recorded id/,
    );
    const dummy = recorded();
    dummy.organizations[0].id = "00000000-0000-4000-8000-000000000001";
    assert.match(validateSeedManifest(dummy, "recorded").join("\n"), /dummy uuid/);
    const realInPlan = recorded();
    assert.match(validateSeedManifest(realInPlan, "plan").join("\n"), /QA300-PLACEHOLDER-ORG-A/);
  });

  it("parses CLI args strictly", () => {
    assert.deepEqual(parseSeedArgs(["--manifest", "s.json"]).errors, []);
    assert.equal(parseSeedArgs(["--manifest", "s.json"]).args.phase, "plan");
    assert.match(parseSeedArgs([]).errors.join("\n"), /--manifest .* is required/);
    assert.match(
      parseSeedArgs(["--manifest", "s.json", "--phase", "live"]).errors.join("\n"),
      /--phase must be plan or recorded/,
    );
    assert.match(parseSeedArgs(["--apply"]).errors.join("\n"), /unknown argument: --apply/);
  });

  it("CLI validates the template offline and refuses a drifting seed", () => {
    const ok = spawnSync(
      process.execPath,
      [join(here, "qa-seed.mjs"), "--manifest", join(here, "qa-seed.template.json")],
      {
        encoding: "utf8",
        env: { ...process.env, SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
      },
    );
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /"identities": 14/);

    const drifting = clone();
    drifting.organizations[0].plan = "starter";
    const root = fixture({ "seed.json": JSON.stringify(drifting) });
    const refused = spawnSync(
      process.execPath,
      [join(here, "qa-seed.mjs"), "--manifest", join(root, "seed.json")],
      { encoding: "utf8" },
    );
    assert.equal(refused.status, 2);
    assert.match(`${refused.stdout}${refused.stderr}`, /LIMIT_BRANCHES_REACHED/);
  });

  it("validator itself touches no network and no environment credential", () => {
    const body = readFileSync(join(here, "qa-seed.mjs"), "utf8");
    assert.doesNotMatch(body, /fetch\(|process\.env|SUPABASE_/);
    assert.doesNotMatch(body, /sb_secret_[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{20,}/);
  });
});
