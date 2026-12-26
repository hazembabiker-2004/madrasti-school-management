// Wave-2 offline coverage measurement (no network, no extra dependency).
//
// The standard Vitest path (`vitest run --coverage`, provider "v8", wired in
// vitest.config.ts) needs @vitest/coverage-v8, which is not in
// devDependencies; installing it needs network access this run must not
// use. Until the FE team adds that dependency, this script measures real
// execution coverage with Node's built-in V8 coverage:
//
//   node src/test/wave2/coverage-report.mjs
//
// It runs the whole suite in the threads pool (the forks pool does not
// flush worker coverage), collects NODE_V8_COVERAGE output, and reports,
// per src/ directory and in total:
//   - file coverage:     product files executed at least once / all files
//   - function coverage: V8 functions with count > 0 / all V8 functions
//   - block coverage:    V8 block ranges with count > 0 / all block ranges
// These are V8 counts over Vite-transformed modules, not Istanbul line
// coverage; they are comparable run-to-run and honest about untouched
// areas (routes, server modules). Output: coverage/summary.{json,md}
// (coverage/ is gitignored). Exit code is the test run's exit code, or 1
// when a coverage floor below is missed (unit gap G4: measured coverage
// must not silently shrink). Floors sit a few points under the measured
// 2026-12-24 wave307 values (files 157/157 = 100%, total functions
// 1883/2399 = 78.5%, blocks 3283/4879 = 67.3%, routes functions
// 170/304 = 55.9%; 734 tests, zero untouched product files) to absorb
// Vite transform variance and in-flight file splits; ratchet them up as
// coverage grows, never down without a recorded reason.
//
// Recalibration 2026-12-25 (wave326, recorded reason): the mosaic
// LoadingState makes route pages settle and render deeper inside tests,
// so V8 compiles far more inner functions and the compiled-only
// denominator grows (total functions 2853 -> 3889, routes 291 -> 882)
// while hit functions also grow (2234 -> 2660, routes 199 -> 333) and
// the suite grows to 832 tests with 206/206 files executed. The old
// floors were calibrated under shallower rendering, so they measured
// compilation depth, not lost coverage. Floors below sit a few points
// under the wave326 measured values (functions 68.4%, blocks 58.4%,
// routes functions 37.8%) and ratchet up from here.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
const rawDir = join(root, "coverage", "v8-raw");
const outDir = join(root, "coverage");

// Environment sanitation (wave337 pentest-5): the coverage gate used
// to inherit the whole operator environment, so NODE_OPTIONS
// (--require/--import preloads), BUN_OPTIONS, NODE_PATH or a stray
// secret reached the test process and could change its verdict.
// Only the same allowlist class as scripts/check-build.mjs passes,
// plus VITE_* (public by design); NODE_V8_COVERAGE is set by this
// script itself, never inherited.
const COVERAGE_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TERM",
  "CI",
  "TZ",
  "FORCE_COLOR",
  "NO_COLOR",
];
export function sanitizedCoverageEnv(env = process.env, coverageDir = rawDir) {
  /** @type {Record<string, string>} */
  const clean = {};
  for (const key of COVERAGE_ENV_ALLOWLIST) if (env[key] !== undefined) clean[key] = env[key];
  for (const [key, value] of Object.entries(env))
    if (key.startsWith("VITE_") && value !== undefined) clean[key] = value;
  clean.NODE_V8_COVERAGE = coverageDir;
  return clean;
}

function main() {
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });

  const vitestBin = join(root, "node_modules", ".bin", "vitest");
  const run = spawnSync(vitestBin, ["run", "--pool=threads"], {
    cwd: root,
    stdio: "inherit",
    env: sanitizedCoverageEnv(),
  });

  // Denominator: every product source file the web suite could execute.
  function walk(dir) {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "test" ? [] : walk(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  }
  const generated = new Set(["src/routeTree.gen.ts", "src/integrations/supabase/types.ts"]);
  const productFiles = walk(join(root, "src"))
    .map((path) => relative(root, path))
    .filter((path) => !generated.has(path))
    .sort();

  // Merge V8 entries across worker processes.
  const byFile = new Map(); // relPath -> Map(fnKey -> {hit, ranges: Map})
  for (const name of existsSync(rawDir) ? readdirSync(rawDir) : []) {
    if (!name.endsWith(".json")) continue;
    const data = JSON.parse(readFileSync(join(rawDir, name), "utf8"));
    for (const entry of data.result ?? []) {
      if (!entry.url.startsWith("file://")) continue;
      const rel = relative(root, fileURLToPath(entry.url));
      if (!rel.startsWith("src/") || rel.startsWith("src/test/") || generated.has(rel)) continue;
      const fns = byFile.get(rel) ?? new Map();
      for (const fn of entry.functions ?? []) {
        const first = fn.ranges?.[0];
        if (!first) continue;
        const key = `${fn.functionName}@${first.startOffset}-${first.endOffset}`;
        const merged = fns.get(key) ?? { hit: false, ranges: new Map() };
        if (first.count > 0) merged.hit = true;
        for (const range of fn.ranges) {
          const rangeKey = `${range.startOffset}-${range.endOffset}`;
          merged.ranges.set(rangeKey, (merged.ranges.get(rangeKey) ?? false) || range.count > 0);
        }
        fns.set(key, merged);
      }
      byFile.set(rel, fns);
    }
  }

  function groupOf(rel) {
    const parts = rel.split("/");
    return parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
  }

  const perFile = productFiles.map((rel) => {
    const fns = byFile.get(rel);
    let functions = 0;
    let functionsHit = 0;
    let blocks = 0;
    let blocksHit = 0;
    if (fns) {
      for (const fn of fns.values()) {
        functions += 1;
        if (fn.hit) functionsHit += 1;
        for (const hit of fn.ranges.values()) {
          blocks += 1;
          if (hit) blocksHit += 1;
        }
      }
    }
    return {
      file: rel,
      group: groupOf(rel),
      executed: Boolean(fns),
      functions,
      functionsHit,
      blocks,
      blocksHit,
    };
  });

  function summarize(rows) {
    const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
    const pct = (hit, total) => (total === 0 ? null : Math.round((hit / total) * 1000) / 10);
    return {
      files: rows.length,
      filesExecuted: rows.filter((row) => row.executed).length,
      filePct: pct(rows.filter((row) => row.executed).length, rows.length),
      functions: sum("functions"),
      functionsHit: sum("functionsHit"),
      functionPct: pct(sum("functionsHit"), sum("functions")),
      blocks: sum("blocks"),
      blocksHit: sum("blocksHit"),
      blockPct: pct(sum("blocksHit"), sum("blocks")),
    };
  }

  const groups = [...new Set(perFile.map((row) => row.group))].sort();
  const summary = {
    generatedAt: new Date().toISOString(),
    method: "Node V8 coverage (NODE_V8_COVERAGE) over `vitest run --pool=threads`",
    note: "Function/block counts over Vite-transformed modules; not Istanbul line coverage. Standard path needs @vitest/coverage-v8 (not installed; no network in this run).",
    testExitCode: run.status,
    total: summarize(perFile),
    byGroup: Object.fromEntries(
      groups.map((g) => [g, summarize(perFile.filter((r) => r.group === g))]),
    ),
    untouchedFiles: perFile.filter((row) => !row.executed).map((row) => row.file),
    perFile,
  };

  const FLOORS = [
    ["total files", summary.total.filePct, 98],
    ["total functions", summary.total.functionPct, 66],
    ["total blocks", summary.total.blockPct, 56],
    ["src/routes functions", summary.byGroup["src/routes"]?.functionPct, 35],
  ];
  const floorFailures = FLOORS.filter(
    ([, actual, floor]) => actual === null || actual === undefined || actual < floor,
  ).map(([label, actual, floor]) => `${label}: ${actual ?? "—"}% < floor ${floor}%`);
  summary.floors = Object.fromEntries(FLOORS.map(([label, , floor]) => [label, floor]));
  summary.floorFailures = floorFailures;

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

  const line = (label, s) =>
    `| ${label} | ${s.filesExecuted}/${s.files} (${s.filePct ?? "—"}%) | ${s.functionsHit}/${s.functions} (${s.functionPct ?? "—"}%) | ${s.blocksHit}/${s.blocks} (${s.blockPct ?? "—"}%) |`;
  const md = [
    "# Coverage summary (wave-2, offline V8 measurement)",
    "",
    `Generated: ${summary.generatedAt} · test exit code: ${run.status}`,
    "",
    summary.note,
    "",
    "| Area | Files executed | Functions hit | Blocks hit |",
    "| --- | --- | --- | --- |",
    line("**Total src/**", summary.total),
    ...groups.map((g) => line(g, summary.byGroup[g])),
    "",
    `Untouched product files: ${summary.untouchedFiles.length} (listed in summary.json).`,
    floorFailures.length === 0
      ? "Coverage floors: all met."
      : `Coverage floors MISSED: ${floorFailures.join("; ")}`,
    "",
  ].join("\n");
  writeFileSync(join(outDir, "summary.md"), md);
  console.log(`\n${md}`);

  process.exit(run.status !== 0 ? (run.status ?? 1) : floorFailures.length > 0 ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
