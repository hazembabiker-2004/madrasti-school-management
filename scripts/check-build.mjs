// Production build gate: zero warnings, with one measured exception.
//
// Rolldown (Vite 8) emits a [PLUGIN_TIMINGS] notice when JS plugin hooks
// dominate plugin time. In this project the named plugins are mandatory
// correctness gates, not optional transforms: TanStack Start's
// import-protection (stops server-only code leaking into the client bundle)
// and the router code-splitter. Their share is a denominator effect — the
// native Rolldown pipeline is fast, so the remaining JS hooks look large in
// percent while the build itself stays in seconds and exits 0. Measured
// 2026-12-24: the same tree reported import-protection at 34%, 48% and 77%
// across runs under varying machine load, with no code change.
//
// So this gate does not silence the notice; it classifies it:
// - a [PLUGIN_TIMINGS] block naming only the allowlisted gate plugins below
//   is printed as a performance notice with its shares, and passes;
// - a [PLUGIN_TIMINGS] block naming any other plugin fails (a new slow
//   plugin is a defect to investigate, not to allowlist blindly);
// - any other warning fails, as before.
// Our own lovable-api-contract plugin is deliberately NOT allowlisted: its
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
        /\[PLUGIN_TIMINGS\] JavaScript callbacks ran for [\d.]+s of the [\d.]+s build \((\d+)%\)\./,
      );
      for (let j = i + 1; j < lines.length; j += 1) {
        // Legacy Rolldown list format: "- <name> (<x>%)".
        const legacy = lines[j].match(/^\s*-\s+(\S+)\s+\((\d+)%\)/);
        if (legacy) {
          plugins.push({ name: legacy[1], share: Number(legacy[2]) });
          continue;
        }
        // Rolldown 1.5 table format:
        // "  9.0s  47%  33  273ms  1.3s  plugin <name> · <hook>"
        // Overlapped hooks print "-" for total and share.
        const table = lines[j].match(
          /^\s*(?:[\d.]+s|-)\s+(\d+)%\s+\d+\s+\S+\s+\S+\s+plugin\s+(\S+)\s+·/,
        );
        const overlapped = lines[j].match(/^\s*-\s+-\s+\d+\s+-\s+-\s+plugin\s+(\S+)\s+·/);
        if (table) plugins.push({ name: table[2], share: Number(table[1]) });
        else if (overlapped) plugins.push({ name: overlapped[1], share: 0 });
        else if (lines[j].includes("total") && lines[j].includes("%build")) continue;
        else if (plugins.length > 0 || lines[j].trim() === "") {
          if (lines[j].trim() === "" && plugins.length === 0) continue;
          break;
        } else break;
      }
      if (plugins.length === 0 && !summary)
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
    const code = line.match(/\[([A-Z][A-Z0-9_]{2,})\]/);
    if (code) problems.push(`build warning [${code[1]}]: ${line.trim()}`);
    else if (/\bwarn(ing)?\b/i.test(line) && !line.includes("PLUGIN_TIMINGS"))
      problems.push(`build warning: ${line.trim()}`);
  }
  return { notices, problems };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const child = spawn(join(root, "node_modules", ".bin", "vite"), ["build"], {
    cwd: root,
    env: process.env,
  });
  let captured = "";
  child.stdout.on("data", (chunk) => {
    captured += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk) => {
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
        "PLUGIN_TIMINGS classified as performance notice (mandatory gate plugins): " +
          plugins.map((p) => `${p.name} ${p.share}%`).join(", "),
      );
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      console.error(`Build check failed: ${problems.length} warning(s).`);
      process.exit(1);
    }
    console.log(
      `Build check passed: ${notices.length} PLUGIN_TIMINGS notice(s), 0 other warnings.`,
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
