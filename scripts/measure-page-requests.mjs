#!/usr/bin/env node
/**
 * Static baseline of the requests the main web pages start.
 *
 * This is a source measurement, not a network capture: it counts the
 * query hooks a page (plus the shell pieces mounted with it) declares,
 * the distinct query-option factories behind them, how many hooks are
 * duplicates of an already-declared query (TanStack Query dedupes
 * those by key at runtime), and the network primitives
 * (`supabase.from` / `.rpc`) inside each distinct factory's body in
 * src/lib. Pagination can turn one primitive into several HTTP calls
 * on very large lists, and conditional queries (permission-gated,
 * search) may not fire for every role — the numbers are therefore a
 * comparable baseline for regressions, never a claim about a live
 * session. Run: node scripts/measure-page-requests.mjs [--json]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SHELL = ["src/components/app/AppShell.tsx", "src/components/app/NotificationCenter.tsx"];
const PAGES = [
  {
    page: "/dashboard",
    files: ["src/routes/dashboard.tsx", "src/components/app/PendingInvitations.tsx", ...SHELL],
  },
  {
    page: "/org",
    files: ["src/routes/org/index.tsx", "src/components/org/MyDaySection.tsx", ...SHELL],
  },
  { page: "/org/students", files: ["src/routes/org/students.tsx", ...SHELL] },
  { page: "/org/fees", files: ["src/routes/org/fees.tsx", ...SHELL] },
  { page: "/org/timetable", files: ["src/routes/org/timetable.tsx", ...SHELL] },
  { page: "/platform", files: ["src/routes/platform/index.tsx", ...SHELL] },
];

const LIB_FILES = [
  "src/lib/session.ts",
  "src/lib/org-api.ts",
  "src/lib/family-api.ts",
  "src/lib/invitations-api.ts",
  "src/lib/school-api.ts",
  "src/lib/school-persons-api.ts",
  "src/lib/finance-api.ts",
  "src/lib/notifications-api.ts",
  "src/lib/self-record-api.ts",
  "src/lib/platform-api.ts",
  "src/lib/timetable-api.ts",
  "src/lib/home-bundle.ts",
];

/** Network primitives in one exported factory's body (brace-matched). */
function factoryPrimitives(libSource, name, seen = new Set()) {
  if (seen.has(name)) return 0;
  seen.add(name);
  const start = libSource.search(new RegExp(`export (?:function|const) ${name}\\b`));
  if (start < 0) return null;
  const rest = libSource.slice(start);
  const nextExport = rest
    .slice(10)
    .search(/\nexport (?:function|const|async function|class|type|interface) /);
  const body = nextExport < 0 ? rest : rest.slice(0, nextExport + 10);
  const primitives = body.match(/\.(?:from|rpc)\s*\(/g)?.length ?? 0;
  // A factory that delegates to a raw fetcher in the same module
  // (fetchOrgProfile, listMyInvitations, …) carries that fetcher's
  // primitives instead of its own.
  if (primitives > 0) return primitives;
  const delegate = body.match(/\b(fetch[A-Z]\w*|list[A-Z]\w*)\s*\(/)?.[1];
  if (delegate && delegate !== name) {
    const inner = factoryPrimitives(libSource, delegate, seen);
    if (inner !== null) return inner;
  }
  // Bundle factories compose other factories: count the composed
  // primitives so bundling never hides network work.
  const composed = [...body.matchAll(/\b(fetch[A-Z]\w*|list[A-Z]\w*)\s*\(/g)].map((m) => m[1]);
  if (composed.length > 0) {
    return composed.reduce((sum, fn) => sum + (factoryPrimitives(libSource, fn, seen) ?? 1), 0);
  }
  return 1;
}

export function measurePageRequests(root) {
  const read = (rel) => {
    try {
      return readFileSync(join(root, rel), "utf8");
    } catch {
      return "";
    }
  };
  const libSource = LIB_FILES.map(read).join("\n");
  return PAGES.map(({ page, files }) => {
    const sources = files.map(read);
    const hooks = sources.reduce(
      (sum, src) =>
        sum + (src.match(/\buseQuery\s*\(|\buseCtx\s*\(|\buseOrgPerms\s*\(/g)?.length ?? 0),
      0,
    );
    // Factories are declared as `useQuery(fooOptions(...))` or, for
    // argument-free const options, `useQuery(fooOptions)`. Imports of
    // the same names must not count, so only useQuery arguments do.
    const factories = sources.flatMap((src) =>
      [...src.matchAll(/\buseQuery\s*\(\s*(?:\{\s*\.\.\.)?([a-z][A-Za-z]*Options)\b/g)].map(
        (m) => m[1],
      ),
    );
    // useCtx/useOrgPerms are queries too, with their own factories.
    const hookQueries = sources.flatMap((src) => [
      ...[...src.matchAll(/\buseCtx\s*\(/g)].map(() => "ctxOptions"),
      ...[...src.matchAll(/\buseOrgPerms\s*\(/g)].map(() => "permsQuery"),
    ]);
    const declared = [...factories, ...hookQueries];
    const distinct = [...new Set(declared)];
    const networkPrimitives = distinct.reduce((sum, name) => {
      if (name === "permsQuery") return sum + 1;
      return sum + (factoryPrimitives(libSource, name) ?? 1);
    }, 0);
    return {
      page,
      files: files.length,
      queryHooks: hooks,
      declaredQueries: declared.length,
      distinctQueries: distinct.length,
      duplicateDeclarations: declared.length - distinct.length,
      networkPrimitives,
      queries: distinct.sort(),
    };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const rows = measurePageRequests(root);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    console.log("page            hooks  distinct  duplicates  network-primitives");
    for (const row of rows) {
      console.log(
        `${row.page.padEnd(16)}${String(row.queryHooks).padEnd(7)}${String(row.distinctQueries).padEnd(10)}${String(row.duplicateDeclarations).padEnd(12)}${row.networkPrimitives}`,
      );
    }
    console.log(
      "\nStatic source baseline (see header): conditional/permission-gated queries and pagination vary by role and data size.",
    );
  }
}
