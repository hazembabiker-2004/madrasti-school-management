// Wave-2 FE <-> RPC contract tests (static, offline; no live Supabase).
//
// frontend-clean.test.ts already pins the phase-db bridge lists against the
// migrations. This file pins the *call sites*: every .rpc("…") in the web
// app (src/) and the Expo app (expo/lib, expo/app) must exist in the
// generated types AND in the SQL, must pass only argument names the
// function declares, must not omit a required argument, and must be
// executable by the `authenticated` role. Likewise every .from("…") table,
// every selected column and every filter/order column must exist in the
// generated Row type. A renamed RPC argument or column therefore fails
// here instead of failing in production against PostgREST.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function walk(dir: string, skip = new Set<string>()): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (skip.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path, skip);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const feFiles = [
  ...walk(join(root, "src"), new Set(["test"])),
  ...walk(join(root, "expo", "lib")),
  ...walk(join(root, "expo", "app")),
].filter((file) => !file.endsWith("types.ts") && !file.endsWith("routeTree.gen.ts"));

// ---- generated types -------------------------------------------------------

const typesText = readFileSync(join(root, "src/integrations/supabase/types.ts"), "utf8");

type FnArgs = { known: Set<string>; required: Set<string> };

function parseFunctions(text: string): Map<string, FnArgs> {
  const section = text.split("    Functions: {")[1]?.split("\n    Enums:")[0] ?? "";
  const fns = new Map<string, FnArgs>();
  const pattern =
    /\n {6}([a-z_0-9]+): \{\n {8}Args: (Record<PropertyKey, never>|\{[\s\S]*?\n {8}\})/g;
  for (const match of section.matchAll(pattern)) {
    const name = match[1] as string;
    const args = match[2] as string;
    if (args.startsWith("Record")) {
      fns.set(name, { known: new Set(), required: new Set() });
      continue;
    }
    const known = new Set<string>();
    const required = new Set<string>();
    for (const key of args.matchAll(/\n {10}([a-z_0-9]+)(\?)?:/g)) {
      known.add(key[1] as string);
      if (!key[2]) required.add(key[1] as string);
    }
    fns.set(name, { known, required });
  }
  return fns;
}

function parseTables(text: string): Map<string, Set<string>> {
  const section = text.split("    Tables: {")[1]?.split("\n    Views:")[0] ?? "";
  const tables = new Map<string, Set<string>>();
  for (const match of section.matchAll(/\n {6}([a-z_0-9]+): \{\n {8}Row: \{([\s\S]*?)\n {8}\}/g)) {
    const columns = new Set<string>();
    for (const col of (match[2] as string).matchAll(/\n {10}([a-z_0-9]+):/g)) {
      columns.add(col[1] as string);
    }
    tables.set(match[1] as string, columns);
  }
  return tables;
}

const functions = parseFunctions(typesText);
const tables = parseTables(typesText);

/** Set-returning RPC result columns, for .order/.eq after .rpc(…). */
function parseFunctionReturns(text: string): Map<string, Set<string>> {
  const section = text.split("    Functions: {")[1]?.split("\n    Enums:")[0] ?? "";
  const returns = new Map<string, Set<string>>();
  const pattern = /\n {6}([a-z_0-9]+): \{[\s\S]*?\n {8}Returns: \{([\s\S]*?)\n {8}\}\[\]/g;
  for (const match of section.matchAll(pattern)) {
    const columns = new Set<string>();
    for (const col of (match[2] as string).matchAll(/\n {10}([a-z_0-9]+):/g)) {
      columns.add(col[1] as string);
    }
    if (columns.size > 0) returns.set(match[1] as string, columns);
  }
  return returns;
}
const functionReturns = parseFunctionReturns(typesText);

// ---- SQL (migrations are canonical; phase01 core lives in docs/sql) -------

const migrationFiles = readdirSync(join(root, "supabase/migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort();
const sql = [
  readFileSync(join(root, "docs/sql/phase01_core.sql"), "utf8"),
  ...migrationFiles.map((name) => readFileSync(join(root, "supabase/migrations", name), "utf8")),
].join("\n");

/** Last definition wins, mirroring create-or-replace order. */
function parseSqlFunctions(
  text: string,
): Map<string, { params: string[]; defaulted: Set<string> }> {
  const defs = new Map<string, { params: string[]; defaulted: Set<string> }>();
  const pattern =
    /create (?:or replace )?function (?:public\.)?([a-z_0-9]+)\s*\(([\s\S]*?)\)\s*returns/gi;
  for (const match of text.matchAll(pattern)) {
    const body = (match[2] as string).trim();
    const params: string[] = [];
    const defaulted = new Set<string>();
    if (body) {
      const parts: string[] = [];
      let depth = 0;
      let current = "";
      for (const ch of body) {
        if (ch === "(") depth += 1;
        if (ch === ")") depth -= 1;
        if (ch === "," && depth === 0) {
          parts.push(current);
          current = "";
        } else {
          current += ch;
        }
      }
      parts.push(current);
      for (const part of parts) {
        const param = part
          .trim()
          .match(/^(?:in\s+|out\s+|inout\s+|variadic\s+)?(_?[a-z_0-9]+)\s+/i);
        if (!param) continue;
        params.push(param[1] as string);
        if (/\bdefault\b/i.test(part)) defaulted.add(param[1] as string);
      }
    }
    defs.set(match[1] as string, { params, defaulted });
  }
  return defs;
}

function parseGrants(text: string): Map<string, Set<string>> {
  // Apply grant/revoke in file order so a later revoke is honoured.
  const roles = new Map<string, Set<string>>();
  const pattern =
    /(grant execute|revoke (?:all|execute)) on function (?:public\.)?([a-z_0-9]+)\s*\([^)]*\)\s*(?:to|from) ([^;]+);/gi;
  for (const match of text.matchAll(pattern)) {
    const name = match[2] as string;
    const set = roles.get(name) ?? new Set<string>();
    for (const role of (match[3] as string).split(",").map((r) => r.trim().toLowerCase())) {
      if ((match[1] as string).toLowerCase().startsWith("grant")) set.add(role);
      else set.delete(role);
    }
    roles.set(name, set);
  }
  return roles;
}

const sqlFunctions = parseSqlFunctions(sql);
const executeGrants = parseGrants(sql);

// ---- FE call sites ----------------------------------------------------------

type RpcCall = {
  file: string;
  line: number;
  name: string;
  argKeys: Set<string>;
  dynamic: boolean; // spread / cast / variable args: required-check is partial
};

function balancedObject(text: string, start: number): string {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

function argKeysOf(objectText: string): Set<string> {
  const keys = new Set<string>();
  for (const match of objectText.matchAll(
    /(?:^|[{,]\s*)(?:\.\.\.\([^)]*?\{\s*)?(_[a-z_0-9]+)\s*:/g,
  )) {
    keys.add(match[1] as string);
  }
  return keys;
}

function rpcCalls(): RpcCall[] {
  const calls: RpcCall[] = [];
  for (const file of feFiles) {
    const text = readFileSync(file, "utf8");
    const pattern =
      /\.rpc(?:<[^>]*>)?\(\s*(?:[^,()]*?\?\s*)?"([a-z_0-9]+)"(?:\s*:\s*"([a-z_0-9]+)")?/g;
    for (const match of text.matchAll(pattern)) {
      const names = [match[1], match[2]].filter((n): n is string => Boolean(n));
      const rest = text.slice((match.index ?? 0) + match[0].length);
      let argKeys = new Set<string>();
      let dynamic = false;
      const objectStart = rest.match(/^\s*,\s*\{/);
      if (objectStart) {
        const objectText = balancedObject(rest, objectStart[0].length - 1);
        argKeys = argKeysOf(objectText);
        dynamic = objectText.includes("...");
      } else if (/^\s*,/.test(rest)) {
        // Cast/variable argument bag (e.g. invite_member): read the declared
        // keys from the cast type; treat as dynamic for the required check.
        dynamic = true;
        const head = rest.slice(0, rest.indexOf(")") + 1);
        argKeys = new Set([...head.matchAll(/(_[a-z_0-9]+)\s*:/g)].map((m) => m[1] as string));
      }
      for (const name of names) {
        calls.push({
          file: relative(root, file),
          line: text.slice(0, match.index).split("\n").length,
          name,
          argKeys,
          dynamic,
        });
      }
    }
  }
  return calls;
}

const calls = rpcCalls();
const calledNames = [...new Set(calls.map((c) => c.name))].sort();

describe("FE <-> RPC contract", () => {
  it("finds a substantial call surface in web + Expo (parser sanity)", () => {
    // 145 parseable Args blocks (export_advanced_report in 140000,
    // list_my_invitations + respond_to_invitation in wave324 160000,
    // plus the four pentest3 durable-authority helpers in
    // 20261225170000: has_permission_durable,
    // has_permission_in_department_durable,
    // permission_authority_expires_at and
    // role_within_durable_authority); check:sql counts 146
    // non-trigger functions (one overload-union Args shape this
    // parser skips).
    expect(functions.size).toBe(145);
    expect(tables.size).toBe(60);
    expect(calls.length).toBeGreaterThanOrEqual(80);
    expect(calledNames.length).toBeGreaterThanOrEqual(69);
  });

  it("every called RPC exists in the generated types and in the SQL", () => {
    const missing = calledNames.filter((name) => !functions.has(name) || !sqlFunctions.has(name));
    expect(missing).toEqual([]);
  });

  it("every called RPC is executable by authenticated and not by anon/public", () => {
    const problems: string[] = [];
    for (const name of calledNames) {
      const roles = executeGrants.get(name) ?? new Set<string>();
      if (!roles.has("authenticated")) problems.push(`${name}: no authenticated grant`);
      if (roles.has("anon")) problems.push(`${name}: anon can execute`);
      if (roles.has("public")) problems.push(`${name}: public can execute`);
    }
    expect(problems).toEqual([]);
  });

  it("call sites pass only declared argument names", () => {
    const problems: string[] = [];
    for (const call of calls) {
      const declared = functions.get(call.name);
      if (!declared) continue;
      for (const key of call.argKeys) {
        if (!declared.known.has(key)) {
          problems.push(`${call.file}:${call.line} ${call.name} passes undeclared ${key}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("call sites omit no required argument (spread/cast sites checked for extras only)", () => {
    const problems: string[] = [];
    for (const call of calls) {
      if (call.dynamic) continue;
      const declared = functions.get(call.name);
      if (!declared) continue;
      for (const key of declared.required) {
        if (!call.argKeys.has(key)) {
          problems.push(`${call.file}:${call.line} ${call.name} omits required ${key}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("generated Args match the SQL parameter names and defaults for called RPCs", () => {
    const problems: string[] = [];
    for (const name of calledNames) {
      const declared = functions.get(name);
      const sqlDef = sqlFunctions.get(name);
      if (!declared || !sqlDef) continue;
      const sqlParams = new Set(sqlDef.params);
      for (const key of declared.known) {
        if (!sqlParams.has(key)) problems.push(`${name}: types arg ${key} not in SQL`);
      }
      for (const param of sqlDef.params) {
        if (!declared.known.has(param)) problems.push(`${name}: SQL param ${param} not in types`);
        const optionalInTypes = declared.known.has(param) && !declared.required.has(param);
        if (optionalInTypes !== sqlDef.defaulted.has(param)) {
          problems.push(
            `${name}: ${param} optional-in-types=${optionalInTypes} default-in-sql=${sqlDef.defaulted.has(param)}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("FE <-> table contract", () => {
  it('every .from("…") table exists in the generated types', () => {
    const problems: string[] = [];
    let sites = 0;
    for (const file of feFiles) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\.from\(\s*"([a-z_0-9]+)"\s*\)/g)) {
        sites += 1;
        if (!tables.has(match[1] as string)) {
          problems.push(`${relative(root, file)}: unknown table ${match[1]}`);
        }
      }
    }
    expect(sites).toBeGreaterThanOrEqual(50);
    expect(problems).toEqual([]);
  });

  it("every selected column exists on its table (literal and *_COLUMNS constants)", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const file of feFiles) {
      const text = readFileSync(file, "utf8");
      const constants = new Map<string, string>();
      for (const match of text.matchAll(/const ([A-Z_]+) =\s*\n?\s*"([^"]+)"/g)) {
        constants.set(match[1] as string, match[2] as string);
      }
      const pattern =
        /\.from\(\s*"([a-z_0-9]+)"\s*\)([\s\S]{0,400}?)\.select\(\s*(?:"([^"]*)"|([A-Z_]+))/g;
      for (const match of text.matchAll(pattern)) {
        const table = match[1] as string;
        if ((match[2] as string).includes(".from(")) continue;
        const columnsText = match[3] ?? constants.get(match[4] as string);
        if (!columnsText || columnsText.trim() === "*") continue;
        const known = tables.get(table);
        if (!known) continue;
        for (const raw of columnsText.split(",")) {
          const column = raw.trim().split(":").at(-1)?.split("(")[0]?.trim() ?? "";
          if (!column) continue;
          checked += 1;
          if (!known.has(column)) {
            problems.push(`${relative(root, file)}: ${table}.${column} not in Row type`);
          }
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(100);
    expect(problems).toEqual([]);
  });

  it("every filter/order column exists on the nearest preceding .from table", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const file of feFiles) {
      const text = readFileSync(file, "utf8");
      const pattern = /\.(?:eq|neq|gt|gte|lt|lte|order|in|is|like|ilike)\(\s*"([a-z_0-9]+)"/g;
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 1500), match.index);
        const froms = [...before.matchAll(/\.from\(\s*"([a-z_0-9]+)"\s*\)/g)];
        const rpcs = [...before.matchAll(/\.rpc(?:<[^>]*>)?\(\s*"([a-z_0-9]+)"/g)];
        const lastFrom = froms.at(-1);
        const lastRpc = rpcs.at(-1);
        // .order/.eq chained on a set-returning RPC (paged grade_results,
        // attendance_summary) names a result column, not a column of the
        // nearest preceding .from table.
        if (lastRpc && (lastRpc.index ?? 0) > (lastFrom?.index ?? -1)) {
          const knownReturns = functionReturns.get(lastRpc[1] as string);
          if (!knownReturns) continue;
          checked += 1;
          if (!knownReturns.has(match[1] as string)) {
            const line = text.slice(0, match.index).split("\n").length;
            problems.push(
              `${relative(root, file)}:${line} rpc ${lastRpc[1]}.${match[1]} not in Returns type`,
            );
          }
          continue;
        }
        const table = lastFrom?.[1];
        if (!table) continue;
        const known = tables.get(table);
        if (!known) continue;
        checked += 1;
        if (!known.has(match[1] as string)) {
          const line = text.slice(0, match.index).split("\n").length;
          problems.push(`${relative(root, file)}:${line} ${table}.${match[1]} not in Row type`);
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(50);
    expect(problems).toEqual([]);
  });

  it("the Expo copy of the generated types is identical apart from its header", () => {
    const stripHeader = (text: string) =>
      text
        .split("\n")
        .filter((line) => !line.startsWith("//"))
        .join("\n")
        .trim();
    const expoTypes = readFileSync(join(root, "expo/integrations/supabase/types.ts"), "utf8");
    expect(stripHeader(expoTypes)).toBe(stripHeader(typesText));
  });
});
