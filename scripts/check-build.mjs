// Production build gate: zero warnings caught by this gate, with measured,
// explicitly classified notices (never silently passed ones).
//
// Rolldown (Vite 8) emits a [PLUGIN_TIMINGS] notice when JS plugin hooks
// dominate plugin time. In this project the named plugins are mandatory
// correctness gates, not optional transforms: TanStack Start's
// import-protection (stops server-only code leaking into the client bundle),
// the router code-splitter, and Tailwind's Vite plugin (the mandatory CSS
// compiler; measured 5% / 1.0s on 2026-12-24 — adopted by explicit decision
// recorded in docs/quality.md, identity-based, no share threshold). Their
// share is a denominator effect — the
// native Rolldown pipeline is fast, so the remaining JS hooks look large in
// percent while the build itself stays in seconds and exits 0. Measured
// 2026-12-24: the same tree reported import-protection at 34%, 48% and 77%
// across runs under varying machine load, with no code change.
//
// The notice is emitted only for this gate: vite.config.ts enables
// Rolldown's bundlerTimings check only when MADRASTI_BUILD_TIMINGS=1,
// which main() below sets for the build it spawns. A plain `vite build`
// therefore prints no [PLUGIN_TIMINGS] notice, while this gate still
// receives and classifies the full measurement — it does not silence it:
// - a [PLUGIN_TIMINGS] block naming only the allowlisted gate plugins below
//   is printed as a performance notice with its shares, and passes;
// - a [PLUGIN_TIMINGS] block naming any other plugin fails (a new slow
//   plugin is a defect to investigate, not to allowlist blindly);
// - a row inside the block this classifier cannot parse fails closed and
//   does not stop scanning the rows after it (an unknown format must not
//   hide a non-allowlisted plugin further down the table);
// - the upstream codeSplitting debugName line is classified explicitly as
//   a printed notice (our groups are string-named; see below);
// - Nitro's ℹ info lines seen in real build logs (auto-generated worker
//   name, generated deploy files) are classified explicitly as printed
//   notices; any other ℹ line fails closed as unclassified, so a new
//   upstream notice cannot slip past unseen;
// - any other warning fails, coded ([CODE]), free-form ("Warning: ...",
//   "DeprecationWarning: ...", "⚠ ...") or Rollup-style "(!) ..." alike.
// Our own madrasti-api-contract plugin is deliberately NOT allowlisted: its
// load hook is serve-only work and is stripped from production builds in
// vite.config.ts, so it reappearing here means that fix regressed.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The whole TanStack Start/Router compiler namespaces: import-protection,
// its transform cache, the server-function compiler and the route
// code-splitter are one mandatory upstream compiler suite. Tailwind's Vite
// plugin is the mandatory CSS compiler (measured 5% / 1.0s on 2026-12-24);
// it is not an optional transform we can drop. Anything outside these
// namespaces — our plugins, Nitro, a future third-party plugin — fails.
const ALLOWED_TIMING_PREFIXES = ["tanstack-start-core:", "tanstack-router:", "@tailwindcss/vite:"];

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

export function classifyBuildOutput(rawOutput) {
  const output = rawOutput.replace(ANSI, "");
  const notices = [];
  const problems = [];
  const lines = output.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes("[PLUGIN_TIMINGS]")) {
      const plugins = [];
      // Rolldown 1.5 format: a single summary line with no per-plugin
      // breakdown ("JavaScript callbacks ran for Xs of the Ys build").
      // It names no plugin, so it cannot prove our own hooks stayed
      // cheap; the root fix for that is stripping the serve-only load
      // hook in vite.config.ts. Classify this exact known format as a
      // printed performance notice, and fail on any other unlisted
      // format instead of passing it silently.
      const summary = line.match(
        /\[PLUGIN_TIMINGS\] JavaScript callbacks ran for [\d.]+s of the [\d.]+s build \((\d+(?:\.\d+)?)%\)\./,
      );
      let sawTableHeader = false;
      for (let j = i + 1; j < lines.length; j += 1) {
        // Legacy Rolldown list format: "- <name> (<x>%)".
        const legacy = lines[j].match(/^\s*-\s+(\S+)\s+\((\d+(?:\.\d+)?)%\)/);
        if (legacy) {
          plugins.push({ name: legacy[1], share: Number(legacy[2]) });
          continue;
        }
        // Rolldown 1.5 table format:
        // "  9.0s  47%  33  273ms  1.3s  plugin <name> · <hook>"
        // Overlapped hooks print "-" for total and share.
        const table = lines[j].match(
          /^\s*(?:[\d.]+(?:ms|s)|-)\s+<?(\d+(?:\.\d+)?)%\s+[\d,]+\s+\S+\s+\S+\s+plugin\s+(\S+)\s+·/,
        );
        const overlapped = lines[j].match(/^\s*-\s+-\s+[\d,]+\s+-\s+-\s+plugin\s+(\S+)\s+·/);
        if (table) plugins.push({ name: table[2], share: Number(table[1]) });
        else if (overlapped) plugins.push({ name: overlapped[1], share: 0 });
        else if (lines[j].includes("total") && lines[j].includes("%build")) {
          sawTableHeader = true;
          continue;
        } else if (/means calls of that hook overlapped/.test(lines[j])) break;
        else if (/^See https:\/\/rolldown\.rs\//.test(lines[j].trim())) break;
        else if (
          /\bplugin\b/.test(lines[j]) ||
          (sawTableHeader && lines[j].includes("%")) ||
          /^\s*-\s+\S+.*%/.test(lines[j])
        ) {
          // A row-shaped line we cannot parse: fail closed, and keep
          // scanning so it cannot hide later rows from the allowlist.
          problems.push(`unclassified PLUGIN_TIMINGS row: ${lines[j].trim()}`);
          continue;
        } else if (lines[j].trim() === "" && plugins.length === 0 && !sawTableHeader) continue;
        else break;
      }
      if (plugins.length === 0 && (!summary || sawTableHeader))
        problems.push(`unclassified PLUGIN_TIMINGS format: ${line.trim()}`);
      notices.push(
        plugins.length > 0
          ? plugins
          : [
              {
                name: "rolldown-js-callbacks (no per-plugin breakdown)",
                share: Number(summary?.[1] ?? 0),
              },
            ],
      );
      for (const plugin of plugins) {
        const allowed = ALLOWED_TIMING_PREFIXES.some((prefix) => plugin.name.startsWith(prefix));
        if (!allowed)
          problems.push(
            `PLUGIN_TIMINGS names non-allowlisted plugin ${plugin.name} (${plugin.share}%); ` +
              "investigate its cost instead of allowlisting it",
          );
      }
      continue;
    }
    // Rolldown asks for a debugName on codeSplitting groups whose name is
    // a function. Our three groups in vite.config.ts are string-named;
    // group [3] comes from Nitro/TanStack internal config. Classify this
    // exact upstream notice explicitly instead of letting it pass unseen.
    if (
      /^`output\.codeSplitting\.groups\[\d+\]\.name` is a function\. Set `output\.codeSplitting\.groups\[\d+\]\.debugName`/.test(
        line.trim(),
      )
    ) {
      notices.push([{ name: "rolldown codeSplitting debugName (upstream group)", share: 0 }]);
      continue;
    }
    // Nitro ℹ info lines from real build logs (audited 2026-12-24 against
    // final3/quality-rerun2+3 and cron1705 quality-genapi): the
    // auto-generated worker name is a deploy-identity default worth
    // printing, and the generated deploy files are routine. Classify
    // exactly those; any other ℹ line is an unclassified notice and
    // fails closed instead of passing silently.
    if (line.includes("ℹ")) {
      const worker = line.match(/^\[nitro\] ℹ Using auto generated worker name: (\S+)\s*$/);
      const generated = line.match(/^(?:\[nitro\] )?ℹ Generated (\S+)\s*$/);
      if (worker)
        notices.push([{ name: `nitro auto-generated worker name (${worker[1]})`, share: 0 }]);
      else if (generated) notices.push([{ name: `nitro generated ${generated[1]}`, share: 0 }]);
      else problems.push(`unclassified build notice: ${line.trim()}`);
      continue;
    }
    // Vite leaves a public/ asset URL that does not exist on disk
    // "unchanged to be resolved at runtime" without the word warning;
    // that is exactly how PR #128 shipped /fonts/*.woff2 as live 404s
    // behind a green build. An unresolved asset is a defect, never a
    // notice.
    if (line.includes("didn't resolve at build time")) {
      problems.push(`unresolved build asset: ${line.trim()}`);
      continue;
    }
    const code = line.match(/\[([A-Z][A-Z0-9_]{2,})\]/);
    if (code) problems.push(`build warning [${code[1]}]: ${line.trim()}`);
    else if (
      // Free-form warnings with no [CODE]: Rollup's "(!) ..." prefix
      // (e.g. the chunk-size notice), a "⚠" marker, and Node-style
      // "DeprecationWarning:"/"ExperimentalWarning:" (no word boundary
      // before "Warning") must not pass unseen.
      /^\(\!\)/.test(line.trim()) ||
      line.includes("⚠") ||
      ((/\bwarn\b/i.test(line) || /warning/i.test(line)) && !line.includes("PLUGIN_TIMINGS"))
    )
      problems.push(`build warning: ${line.trim()}`);
  }
  return { notices, problems };
}

// The Vite build inherits only an allowlist of the operator
// environment (wave333 supply-10): a service-role key or other secret
// in the shell must never reach build plugins or be embedded by a
// stray import.meta.env read. VITE_* is public-by-design (embedded in
// the client bundle) and is the only prefix passed through.
// NODE_OPTIONS is deliberately absent (wave337 pentest-5): it is a
// code-execution channel (--require/--import preload arbitrary code
// into the Vite process), so passing it through would hand the build
// gate's verdict to whatever the shell environment named. The same
// applies to NODE_PATH and BUN_OPTIONS: no loader/preload variable
// is ever allowlisted here.
const BUILD_ENV_ALLOWLIST = [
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
export function sanitizedBuildEnv(env = process.env) {
  /** @type {Record<string, string>} */
  const clean = {};
  for (const key of BUILD_ENV_ALLOWLIST) if (env[key] !== undefined) clean[key] = env[key];
  for (const [key, value] of Object.entries(env))
    if (key.startsWith("VITE_") && value !== undefined) clean[key] = value;
  // Compile gate only: production builds fail closed without an
  // expected project ref, so supply a fabricated one when the
  // operator environment has none. A real deployment build still
  // requires the real value from its own environment.
  if (!clean.VITE_EXPECTED_SUPABASE_PROJECT_REF?.trim())
    clean.VITE_EXPECTED_SUPABASE_PROJECT_REF = "aaaaaaaaaaaaaaaaaaaa";
  clean.NODE_ENV = "production";
  clean.MADRASTI_BUILD_TIMINGS = "1";
  return clean;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const child = spawn(join(root, "node_modules", ".bin", "vite"), ["build"], {
    cwd: root,
    env: sanitizedBuildEnv(),
  });
  let captured = "";
  child.stdout?.on("data", (chunk) => {
    captured += chunk;
    process.stdout.write(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    captured += chunk;
    process.stderr.write(chunk);
  });
  child.on("error", (error) => {
    console.error(`Build check could not start vite: ${error.message}`);
    process.exit(2);
  });
  child.on("close", (status) => {
    if (status !== 0) process.exit(status ?? 1);
    const { notices, problems } = classifyBuildOutput(captured);
    for (const plugins of notices)
      console.log(
        "Build notice classified explicitly (mandatory gate plugins / upstream): " +
          plugins.map((p) => `${p.name} ${p.share}%`).join(", "),
      );
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      console.error(`Build check failed: ${problems.length} warning(s).`);
      process.exit(1);
    }
    console.log(
      `Build check passed: ${notices.length} classified notice(s), ` +
        "0 other warnings caught by this gate.",
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
