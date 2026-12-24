import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PHASE_RPCS, PHASE_TABLES } from "@/lib/phase-db";
import { shouldRetryQuery } from "@/lib/query-client";

describe("shouldRetryQuery", () => {
  it("never retries deterministic backend errors", () => {
    expect(shouldRetryQuery(0, { code: "42501", message: "permission denied" })).toBe(false);
    expect(shouldRetryQuery(0, { code: "PGRST116", message: "no rows" })).toBe(false);
  });

  it("retries network failures at most twice", () => {
    expect(shouldRetryQuery(0, new TypeError("fetch failed"))).toBe(true);
    expect(shouldRetryQuery(1, new TypeError("fetch failed"))).toBe(true);
    expect(shouldRetryQuery(2, new TypeError("fetch failed"))).toBe(false);
  });
});

describe("phase-db bridge stays in sync with the migrations", () => {
  const migrationsDir = join(process.cwd(), "supabase", "migrations");
  const migrationFiles = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql"));
  const sql = migrationFiles
    .map((name) => readFileSync(join(migrationsDir, name), "utf8"))
    .join("\n");
  // Table completeness is scoped to the phase 07-12 migrations: the bridge
  // deliberately does not list phase 01 platform tables (platform_settings,
  // identifier_sequences, …), which no phase API may reach through it.
  const phaseSql = migrationFiles
    .filter((name) => /_phase(07|08|09|10|11|12)_/.test(name))
    .map((name) => readFileSync(join(migrationsDir, name), "utf8"))
    .join("\n");
  const phase01 = readFileSync(join(process.cwd(), "docs", "sql", "phase01_core.sql"), "utf8");

  const createdTables = [
    ...phaseSql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_]+)/gi),
  ].map((match) => match[1] as string);
  const definedFunctions = new Set(
    [
      ...`${sql}\n${phase01}`.matchAll(/create (?:or replace )?function (?:public\.)?([a-z_]+)/gi),
    ].map((match) => match[1] as string),
  );

  it("knows every table the phase 07-12 migrations create", () => {
    // finance_number_sequences is an internal counter with no client grant;
    // it must stay unreachable through the bridge, not listed in it.
    const internal = new Set(["finance_number_sequences"]);
    for (const table of createdTables) {
      if (internal.has(table)) expect(PHASE_TABLES).not.toContain(table);
      else expect(PHASE_TABLES).toContain(table);
    }
  });

  it("lists no table that no migration creates (phase 01 tables aside)", () => {
    for (const table of PHASE_TABLES) {
      if (table === "persons" || table === "issued_identifiers") continue;
      expect(createdTables).toContain(table);
    }
  });

  it("lists only RPCs a migration defines", () => {
    for (const rpc of PHASE_RPCS) expect(definedFunctions.has(rpc)).toBe(true);
  });
});
