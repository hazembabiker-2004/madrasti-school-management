// Supply-chain / configuration gate (wave333 supply-1,3,5,7,8).
// Structural checks with no new dependencies: workflow YAML shape and
// secret placement, install flags, shell syntax, eas.json schema and
// pins, Expo test discovery, and the pruned-dependency denylist.
// Honest limit: this is not a full YAML parser; it fails closed on
// the shapes this repository actually uses (tabs, unpinned actions,
// job-level secrets, floating runners/images).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const readJson = (path) => JSON.parse(read(path));

export function checkWorkflowText(name, text) {
  const problems = [];
  const lines = text.split("\n");
  if (/\t/.test(text)) problems.push(`${name}: tab indentation in YAML`);
  if (/pull_request_target/.test(text)) problems.push(`${name}: pull_request_target is forbidden`);
  if (!/^permissions:\n {2}contents: read$/m.test(text))
    problems.push(`${name}: top-level permissions must be exactly contents: read`);
  for (const line of lines) {
    const uses = line.match(/uses:\s*(\S+)/);
    if (uses && !/@[0-9a-f]{40}$/.test(uses[1].replace(/\s*#.*$/, "")))
      problems.push(`${name}: action not pinned to a full SHA: ${uses[1]}`);
    if (/runs-on:\s*\S*-latest/.test(line))
      problems.push(`${name}: floating runner ${line.trim()}`);
    if (/\bbun install\b/.test(line) && !line.trim().startsWith("#")) {
      for (const flag of ["--frozen-lockfile", "--ignore-scripts", "--minimum-release-age=86400"])
        if (!line.includes(flag))
          problems.push(`${name}: bun install missing ${flag}: ${line.trim()}`);
    }
  }
  // Secret placement (supply-1): a secrets.* reference may appear only
  // inside a step's env (indent >= 8 under a step), never at workflow
  // or job level where checkout/setup/install steps would inherit it.
  let inSteps = false;
  for (const line of lines) {
    if (/^ {4}steps:\s*$/.test(line)) inSteps = true;
    else if (/^ {2}\S/.test(line)) inSteps = false;
    if (/secrets\./.test(line) && !line.trim().startsWith("#")) {
      const indent = line.match(/^ */)[0].length;
      if (!inSteps || indent < 8)
        problems.push(`${name}: secret outside a step env: ${line.trim()}`);
    }
  }
  return problems;
}

export function checkEas(eas) {
  const problems = [];
  const topKeys = new Set(["build", "cli", "submit"]);
  for (const key of Object.keys(eas))
    if (!topKeys.has(key)) problems.push(`eas.json: unknown top key ${key}`);
  if (!/^\d+\.\d+\.\d+$/.test(eas.cli?.version ?? ""))
    problems.push("eas.json: cli.version must be an exact x.y.z pin");
  const profileKeys = new Set([
    "extends",
    "android",
    "ios",
    "env",
    "distribution",
    "environment",
    "developmentClient",
    "autoIncrement",
    "node",
    "pnpm",
    "bun",
    "yarn",
  ]);
  for (const [name, profile] of Object.entries(eas.build ?? {})) {
    for (const key of Object.keys(profile))
      if (!profileKeys.has(key)) problems.push(`eas.json: profile ${name} unknown key ${key}`);
    for (const platform of ["android", "ios"]) {
      const image = profile[platform]?.image;
      if (!image || ["latest", "auto"].includes(image) || /^sdk-\d+$/.test(image))
        problems.push(
          `eas.json: profile ${name} ${platform}.image must be a full pinned image name`,
        );
    }
  }
  for (const [variant, minSdk] of [
    ["lite", 26],
    ["modern", 30],
  ]) {
    const cmd = eas.build?.[variant]?.android?.gradleCommand ?? "";
    if (!cmd.includes(`-Pandroid.minSdkVersion=${minSdk}`))
      problems.push(`eas.json: ${variant} gradleCommand must set minSdkVersion=${minSdk}`);
    if (eas.build?.[variant]?.android?.buildType !== "apk")
      problems.push(`eas.json: ${variant} must build an apk`);
  }
  if (eas.build?.development?.developmentClient)
    problems.push("eas.json: developmentClient requires expo-dev-client (pruned, supply-7)");
  return problems;
}

export const PRUNED_DEPENDENCIES = ["expo-dev-client", "drizzle-orm", "drizzle-kit"];

export function checkPackages(rootPkg, expoPkg) {
  const problems = [];
  const all = {
    ...rootPkg.dependencies,
    ...rootPkg.devDependencies,
    ...expoPkg.dependencies,
    ...expoPkg.devDependencies,
  };
  for (const name of PRUNED_DEPENDENCIES)
    if (name in all) problems.push(`pruned dependency reintroduced: ${name}`);
  if (JSON.stringify(expoPkg.trustedDependencies ?? null) !== "[]")
    problems.push("expo/package.json: trustedDependencies must be [] (no install scripts)");
  if (expoPkg.scripts?.test !== "bun test")
    problems.push(
      "expo/package.json: test script must be discovery-based `bun test`, not a manual file list",
    );
  return problems;
}

export function discoverExpoTests(base = join(root, "expo")) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.test\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) found.push(path);
    }
  };
  walk(base);
  return found.sort();
}

function main() {
  const problems = [];
  const workflowDir = join(root, ".github", "workflows");
  const workflows = existsSync(workflowDir)
    ? readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f))
    : [];
  if (workflows.length === 0) problems.push("no workflow files under .github/workflows");
  for (const file of workflows)
    problems.push(...checkWorkflowText(file, read(join(".github/workflows", file))));
  // The docs template is a workflow in waiting; hold it to the same bar.
  if (existsSync(join(root, "docs/github-actions-ci.yml")))
    problems.push(
      ...checkWorkflowText("docs/github-actions-ci.yml", read("docs/github-actions-ci.yml")),
    );
  for (const file of readdirSync(join(root, "scripts")).filter(
    (f) => f.endsWith(".sh") || f === "pre-commit",
  )) {
    const result = spawnSync("bash", ["-n", join(root, "scripts", file)], { encoding: "utf8" });
    if (result.status !== 0)
      problems.push(`scripts/${file}: bash -n failed: ${result.stderr.trim()}`);
  }
  problems.push(...checkEas(readJson("expo/eas.json")));
  problems.push(...checkPackages(readJson("package.json"), readJson("expo/package.json")));
  const expoTests = discoverExpoTests();
  if (expoTests.length === 0) problems.push("expo: no test files discovered");
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-supply: ${problem}`);
    console.error(`Supply check failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(
    `Supply check passed: ${workflows.length} workflow(s), eas pins, shell syntax, ` +
      `${expoTests.length} expo test files discovered.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
