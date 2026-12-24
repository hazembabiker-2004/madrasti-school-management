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
    assert.match(output, /emitted a WARNING/);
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
  *17_team150_sql_a*|*16_f345*|*18_be_sql_b120000*)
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
      "supabase/migrations/20261223233659_phase01_default_privileges.sql": "select 1;\n",
      "supabase/migrations/20261223233700_phase01_core.sql": "select 1;\n",
      "supabase/migrations/20261223233701_phase01_grants.sql": "select 1;\n",
      "supabase/migrations/20261223233800_phase06_db_security.sql": "select 1;\n",
      "supabase/tests/ci_bootstrap.sql": "select 1;\n",
      "supabase/tests/tenant_isolation.sql": "select 1;\n",
      "supabase/tests/expected-counts.txt": "tenant_isolation 7\n",
    };
    const markers = {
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
    const { problems } = classifyBuildOutput(timings("  - lovable-api-contract (15%)"));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-allowlisted plugin lovable-api-contract/);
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
      table15("   2.0s     11%   2557    1ms    9ms  plugin lovable-api-contract · load\n"),
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-allowlisted plugin lovable-api-contract/);
  });

  it("classifies the upstream codeSplitting debugName notice explicitly", () => {
    const { notices, problems } = classifyBuildOutput(
      "`output.codeSplitting.groups[3].name` is a function. Set `output.codeSplitting.groups[3].debugName` so the bundler timing report can identify this group.\n",
    );
    assert.deepEqual(problems, []);
    assert.equal(notices.length, 1);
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
