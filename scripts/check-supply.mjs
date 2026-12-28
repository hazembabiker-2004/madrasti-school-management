// Supply-chain / configuration gate (wave333 supply-1,3,5,7,8;
// wave337 pentest-5 supply closures).
//
// Workflow checking is structural, not regex-over-text: a small
// YAML-subset parser below builds the actual mapping/sequence tree
// (block scalars, flow sequences, quoted scalars) and every rule
// runs on that tree, so a secret inside `run:`, an install flag
// hiding in a comment, or a job-level `permissions:` cannot slip
// past a line pattern. The subset is deliberately narrow and fails
// closed: anchors, aliases, merge keys, tags, flow mappings,
// duplicate keys and inconsistent indentation are all problems,
// because this repository's workflows use none of them and a shape
// the parser cannot prove is a shape the gate must not wave through.
// No new dependency: adding a YAML package to check the supply
// chain would itself be supply chain.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const readJson = (path) => JSON.parse(read(path));

// ---------------------------------------------------------------------------
// YAML subset parser (fail closed)
// ---------------------------------------------------------------------------

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function parseScalar(raw, name, problems, lineNo) {
  const text = raw.trim();
  if (text === "") return null;
  if (/^[&*!]/.test(text) || /\s[&*][A-Za-z0-9_-]+(\s|$)/.test(text)) {
    problems.push(`${name}:${lineNo}: YAML anchor/alias/tag is forbidden (unprovable shape)`);
    return text;
  }
  if (text.startsWith("{")) {
    problems.push(`${name}:${lineNo}: flow mapping is forbidden (unprovable shape)`);
    return text;
  }
  if (text.startsWith("[")) {
    if (!text.endsWith("]")) {
      problems.push(`${name}:${lineNo}: unterminated flow sequence`);
      return text;
    }
    const inner = text.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((part) => parseScalar(part, name, problems, lineNo));
  }
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    try {
      return JSON.parse(text);
    } catch {
      problems.push(`${name}:${lineNo}: malformed double-quoted scalar`);
      return text;
    }
  }
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
    return text.slice(1, -1).replaceAll("''", "'");
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null" || text === "~") return null;
  if (/^-?\d+$/.test(text)) return Number(text);
  return text;
}

export function parseWorkflowYaml(name, text) {
  const problems = [];
  if (/\t/.test(text)) problems.push(`${name}: tab indentation in YAML`);
  const rawLines = text.split("\n");
  // Preprocess into significant lines, keeping block-scalar bodies raw.
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const stripped = stripComment(rawLines[i]).replace(/\s+$/, "");
    if (stripped.trim() === "") continue;
    const indent = stripped.match(/^ */)[0].length;
    lines.push({ indent, content: stripped.slice(indent), lineNo: i + 1, raw: rawLines[i] });
  }

  let pos = 0;
  const peek = () => lines[pos];

  function parseBlock(indent) {
    const first = peek();
    if (!first || first.indent < indent) return null;
    if (first.indent > indent) {
      problems.push(`${name}:${first.lineNo}: inconsistent indentation`);
      return null;
    }
    if (first.content === "-" || first.content.startsWith("- ")) return parseSequence(indent);
    return parseMapping(indent);
  }

  function parseMapping(indent) {
    const map = {};
    while (peek() && peek().indent === indent && !peek().content.startsWith("- ")) {
      const line = peek();
      const match = line.content.match(/^([A-Za-z0-9_-]+|"[^"]+"|'[^']+'):(?:\s+(.*))?$/);
      if (!match) {
        problems.push(`${name}:${line.lineNo}: unparseable mapping line: ${line.content}`);
        pos += 1;
        continue;
      }
      const key = match[1].replace(/^["']|["']$/g, "");
      if (key === "<<") problems.push(`${name}:${line.lineNo}: YAML merge key is forbidden`);
      if (Object.hasOwn(map, key))
        problems.push(`${name}:${line.lineNo}: duplicate key ${key} (later value would hide)`);
      pos += 1;
      map[key] = parseValue(match[2], indent, line);
    }
    return map;
  }

  function parseSequence(indent) {
    const seq = [];
    while (peek() && peek().indent === indent && peek().content.startsWith("-")) {
      const line = peek();
      const rest = line.content === "-" ? "" : line.content.slice(2);
      if (rest === "") {
        pos += 1;
        seq.push(parseBlock(indent + 2) ?? parseBlock(peek()?.indent ?? indent + 2));
      } else if (/^([A-Za-z0-9_-]+):(\s|$)/.test(rest)) {
        // Inline first key of a mapping whose other keys sit at indent+2.
        lines[pos] = { ...line, indent: indent + 2, content: rest };
        seq.push(parseMapping(indent + 2));
      } else {
        pos += 1;
        seq.push(parseScalar(rest, name, problems, line.lineNo));
      }
    }
    return seq;
  }

  function parseValue(inline, indent, line) {
    if (inline !== undefined && inline !== "") {
      if (/^[|>][+-]?$/.test(inline.trim())) {
        // Block scalar: collect following lines deeper than the key.
        const body = [];
        let bodyIndent = null;
        while (peek() && peek().indent > indent) {
          if (bodyIndent === null) bodyIndent = peek().indent;
          body.push(" ".repeat(Math.max(0, peek().indent - bodyIndent)) + peek().content);
          pos += 1;
        }
        return body.join(inline.startsWith(">") ? " " : "\n");
      }
      return parseScalar(inline, name, problems, line.lineNo);
    }
    const next = peek();
    if (!next || next.indent <= indent) return null;
    return parseBlock(next.indent);
  }

  const value = lines.length > 0 ? parseBlock(lines[0].indent) : null;
  if (pos < lines.length)
    problems.push(`${name}:${lines[pos].lineNo}: trailing unparsed YAML structure`);
  return { value, problems };
}

// ---------------------------------------------------------------------------
// Workflow semantics
// ---------------------------------------------------------------------------

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const SECRET_EXPR = /^\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}$/;
const VARS_EXPR = /^\$\{\{\s*vars\.([A-Z0-9_]+)\s*\}\}$/;

function checkEnvMap(name, where, env, problems, { allowSecrets }) {
  if (env === undefined) return;
  if (!isMap(env)) {
    problems.push(`${name}: ${where} env must be a mapping`);
    return;
  }
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      problems.push(`${name}: ${where} env ${key} must be a scalar`);
      continue;
    }
    const text = String(value);
    if (text.includes("secrets.")) {
      if (!allowSecrets || !SECRET_EXPR.test(text))
        problems.push(
          `${name}: secret outside a step env: ${where} env ${key} must be exactly ` +
            "${{ secrets.NAME }} in a step env, nothing else",
        );
    } else if (text.includes("vars.") && (!allowSecrets || !VARS_EXPR.test(text))) {
      problems.push(`${name}: vars expression outside a step env: ${where} env ${key}`);
    } else if (!allowSecrets && text.includes("${{")) {
      problems.push(`${name}: expression in ${where} env ${key} is forbidden`);
    }
  }
}

function checkRunScript(name, where, run, problems) {
  if (typeof run !== "string") {
    problems.push(`${name}: ${where} run must be a string`);
    return;
  }
  if (run.includes("secrets.") || run.includes("vars."))
    problems.push(
      `${name}: secret outside a step env: ${where} run references secrets/vars directly; ` +
        "pass it through the step env",
    );
  if (run.includes("${{"))
    problems.push(
      `${name}: ${where} run contains a \${{ }} expression (script injection); ` +
        "pass values through the step env",
    );
  // Join backslash continuations, then strip shell comments so a
  // flag named only in a comment cannot satisfy the install rule.
  const joined = run.replace(/\\\n/g, " ");
  for (const rawLine of joined.split("\n")) {
    const line = stripComment(rawLine);
    for (const segment of line.split(/&&|\|\||;|\|/)) {
      const tokens = segment.trim().split(/\s+/).filter(Boolean);
      // Normalize `bun --cwd <dir> install` / `bun i` spellings so
      // alternate forms cannot dodge the frozen-install rule.
      const bunAt = tokens.indexOf("bun");
      const bunTail = bunAt >= 0 ? tokens.slice(bunAt + 1) : [];
      while (bunTail[0] === "--cwd") bunTail.splice(0, 2);
      const bunInstall =
        bunAt >= 0 && (bunTail[0] === "install" || bunTail[0] === "i") ? tokens.slice(bunAt) : null;
      if (bunInstall) {
        for (const flag of ["--frozen-lockfile", "--ignore-scripts", "--minimum-release-age=86400"])
          if (!bunInstall.includes(flag))
            problems.push(`${name}: bun install missing ${flag}: ${segment.trim()}`);
      }
      if (
        tokens[0] === "bunx" ||
        tokens[0] === "npx" ||
        (bunAt >= 0 && ["add", "x", "create"].includes(bunTail[0])) ||
        (tokens[0] === "npm" && ["install", "i", "ci"].includes(tokens[1])) ||
        (tokens[0] === "yarn" && tokens[1] !== "--version") ||
        (tokens[0] === "pnpm" && ["install", "add"].includes(tokens[1]))
      )
        problems.push(`${name}: unguarded package install in ${where}: ${segment.trim()}`);
      if (tokens[0] === "eval") problems.push(`${name}: eval in ${where} run is forbidden`);
    }
    if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/.test(line))
      problems.push(`${name}: download piped to a shell in ${where}: ${line.trim()}`);
  }
}

export function checkWorkflowText(name, text) {
  const { value: wf, problems } = parseWorkflowYaml(name, text);
  if (!isMap(wf)) return [...problems, `${name}: workflow must be a mapping`];
  const topKeys = new Set(["name", "on", "permissions", "concurrency", "jobs"]);
  for (const key of Object.keys(wf))
    if (!topKeys.has(key))
      problems.push(
        `${name}: top-level key ${key} is forbidden (env/defaults would widen every job)`,
      );
  if (JSON.stringify(wf.permissions) !== JSON.stringify({ contents: "read" }))
    problems.push(`${name}: top-level permissions must be exactly contents: read`);
  const triggers = isMap(wf.on) ? Object.keys(wf.on) : [];
  for (const trigger of triggers) {
    if (trigger === "pull_request_target")
      problems.push(`${name}: pull_request_target is forbidden`);
    else if (!["push", "pull_request", "schedule", "workflow_dispatch"].includes(trigger))
      problems.push(`${name}: trigger ${trigger} is not allowlisted`);
  }
  if (triggers.length === 0) problems.push(`${name}: no triggers declared`);
  if (!isMap(wf.jobs) || Object.keys(wf.jobs).length === 0) {
    problems.push(`${name}: jobs must be a non-empty mapping`);
    return problems;
  }
  const jobKeys = new Set([
    "name",
    "concurrency",
    "runs-on",
    "timeout-minutes",
    "services",
    "env",
    "steps",
    "if",
  ]);
  for (const [jobName, job] of Object.entries(wf.jobs)) {
    const where = `job ${jobName}`;
    if (!isMap(job)) {
      problems.push(`${name}: ${where} must be a mapping`);
      continue;
    }
    for (const key of Object.keys(job)) {
      if (key === "permissions")
        problems.push(
          `${name}: ${where} declares job-level permissions; jobs inherit top-level contents: read only`,
        );
      else if (key === "uses")
        problems.push(`${name}: ${where} is a reusable-workflow call (uses:), forbidden`);
      else if (key === "strategy" || key === "container")
        problems.push(`${name}: ${where} ${key} is forbidden (dynamic runner/image)`);
      else if (!jobKeys.has(key)) problems.push(`${name}: ${where} unknown key ${key}`);
    }
    if (job["runs-on"] !== "ubuntu-24.04")
      problems.push(
        `${name}: floating runner ${where} runs-on must be exactly ubuntu-24.04, got ${JSON.stringify(job["runs-on"])}`,
      );
    if (!Number.isInteger(job["timeout-minutes"]) || job["timeout-minutes"] < 1)
      problems.push(`${name}: ${where} must declare a positive timeout-minutes`);
    checkEnvMap(name, where, job.env, problems, { allowSecrets: false });
    if (job.services !== undefined) {
      if (!isMap(job.services)) problems.push(`${name}: ${where} services must be a mapping`);
      else
        for (const [svc, spec] of Object.entries(job.services)) {
          if (!isMap(spec)) continue;
          for (const key of Object.keys(spec))
            if (!["image", "env", "ports", "options"].includes(key))
              problems.push(`${name}: ${where} service ${svc} unknown key ${key}`);
          if (!/@sha256:[0-9a-f]{64}$/.test(String(spec.image ?? "")))
            problems.push(
              `${name}: ${where} service ${svc} image must be digest-pinned (@sha256:…)`,
            );
          checkEnvMap(name, `${where} service ${svc}`, spec.env, problems, {
            allowSecrets: false,
          });
        }
    }
    if (!Array.isArray(job.steps) || job.steps.length === 0) {
      problems.push(`${name}: ${where} steps must be a non-empty list`);
      continue;
    }
    job.steps.forEach((step, index) => {
      const stepWhere = `${where} step ${index + 1}`;
      if (!isMap(step)) {
        problems.push(`${name}: ${stepWhere} must be a mapping`);
        return;
      }
      for (const key of Object.keys(step))
        if (!["name", "uses", "with", "run", "env", "if", "id"].includes(key))
          problems.push(`${name}: ${stepWhere} unknown key ${key}`);
      if (Boolean(step.uses) === Boolean(step.run))
        problems.push(`${name}: ${stepWhere} must have exactly one of uses/run`);
      if (step.uses) {
        if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(String(step.uses)))
          problems.push(`${name}: action not pinned to a full SHA: ${step.uses}`);
        if (isMap(step.with)) {
          for (const [key, value] of Object.entries(step.with)) {
            if (String(value).includes("secrets.") || String(value).includes("vars."))
              problems.push(`${name}: secret outside a step env: ${stepWhere} with.${key}`);
            if (key === "bun-version" && !/^\d+\.\d+\.\d+$/.test(String(value)))
              problems.push(`${name}: ${stepWhere} bun-version must be an exact x.y.z pin`);
          }
          if (String(step.uses).startsWith("actions/checkout@")) {
            if (step.with["persist-credentials"] !== false)
              problems.push(`${name}: ${stepWhere} checkout must set persist-credentials: false`);
            for (const key of Object.keys(step.with))
              if (!["persist-credentials", "fetch-depth"].includes(key))
                problems.push(`${name}: ${stepWhere} checkout with.${key} is not allowlisted`);
          }
        }
      }
      checkEnvMap(name, stepWhere, step.env, problems, { allowSecrets: true });
      if (step.run) checkRunScript(name, stepWhere, step.run, problems);
    });
  }
  return problems;
}

// ---------------------------------------------------------------------------
// EAS environment / runtime pins (pentest-5: تثبيت-بيئة-EAS)
// ---------------------------------------------------------------------------

const ANDROID_IMAGE = /^ubuntu-(\d+\.\d+)-jdk-(\d+)-ndk-r(\d+[a-z]?)-sdk-(\d+)$/;
const IOS_IMAGE = /^macos-[a-z]+-\d+\.\d+-xcode-\d+\.\d+$/;
export const EXPECTED_GRADLE_COMMAND = {
  lite: ":app:assembleRelease -Pandroid.minSdkVersion=26 -PreactNativeArchitectures=armeabi-v7a,arm64-v8a -Pandroid.enableShrinkResourcesInReleaseBuilds=true",
  modern:
    ":app:assembleRelease -Pandroid.minSdkVersion=30 -PreactNativeArchitectures=arm64-v8a -Pandroid.enableShrinkResourcesInReleaseBuilds=true",
};
const EAS_PROFILES = {
  development: { distribution: "internal", environment: "development", buildType: "apk" },
  preview: { distribution: "internal", environment: "preview", buildType: "apk" },
  production: { distribution: undefined, environment: "production", buildType: "app-bundle" },
  lite: { distribution: "internal", environment: "production", buildType: "apk" },
  modern: { distribution: "internal", environment: "production", buildType: "apk" },
};

export function checkEas(eas, context = {}) {
  const problems = [];
  const topKeys = new Set(["build", "cli", "submit"]);
  for (const key of Object.keys(eas))
    if (!topKeys.has(key)) problems.push(`eas.json: unknown top key ${key}`);
  for (const key of Object.keys(eas.cli ?? {}))
    if (!["version", "appVersionSource"].includes(key))
      problems.push(`eas.json: cli unknown key ${key}`);
  if (!/^\d+\.\d+\.\d+$/.test(eas.cli?.version ?? ""))
    problems.push("eas.json: cli.version must be an exact x.y.z pin");
  if (eas.cli?.appVersionSource !== "remote")
    problems.push("eas.json: cli.appVersionSource must stay pinned to remote");
  if (JSON.stringify(eas.submit) !== JSON.stringify({ production: {} }))
    problems.push("eas.json: submit must be exactly { production: {} } until store accounts exist");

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
  const profiles = eas.build ?? {};
  for (const name of Object.keys(EAS_PROFILES))
    if (!profiles[name]) problems.push(`eas.json: profile ${name} is missing`);
  for (const [name, profile] of Object.entries(profiles)) {
    const expected = EAS_PROFILES[name];
    if (!expected) {
      problems.push(`eas.json: unknown profile ${name}`);
      continue;
    }
    for (const key of Object.keys(profile))
      if (!profileKeys.has(key)) problems.push(`eas.json: profile ${name} unknown key ${key}`);
    if (profile.extends !== undefined) {
      if (!profiles[profile.extends])
        problems.push(`eas.json: profile ${name} extends unknown profile ${profile.extends}`);
      if ((name === "lite" || name === "modern") && profile.extends !== "production")
        problems.push(`eas.json: profile ${name} must extend production`);
      if (name !== "lite" && name !== "modern")
        problems.push(`eas.json: profile ${name} must not extend another profile`);
    }
    // Environment is pinned per profile, never inherited silently:
    // lite/modern are production-environment APKs, stated explicitly
    // so an extends change cannot quietly re-point their EAS env.
    if (profile.environment !== expected.environment)
      problems.push(
        `eas.json: profile ${name} environment must be explicitly ${expected.environment}`,
      );
    if ("distribution" in expected && profile.distribution !== expected.distribution)
      problems.push(
        `eas.json: profile ${name} distribution must be explicitly ${expected.distribution}`,
      );
    if (profile.developmentClient !== false)
      problems.push(
        `eas.json: profile ${name} developmentClient must be explicitly false (expo-dev-client pruned, supply-7)`,
      );
    const expectAuto = ["production", "lite", "modern"].includes(name);
    if (Boolean(profile.autoIncrement) !== expectAuto)
      problems.push(`eas.json: profile ${name} autoIncrement must be ${expectAuto}`);
    for (const tool of ["node", "pnpm", "bun", "yarn"])
      if (profile[tool] !== undefined && !/^\d+\.\d+\.\d+$/.test(String(profile[tool])))
        problems.push(`eas.json: profile ${name} ${tool} must be an exact x.y.z pin`);
    // Env: the variant flag is the only profile env this project
    // sets in eas.json. Supabase URL/key and any secret arrive via
    // EAS environment variables, never from this file; NODE_OPTIONS
    // and friends are code-execution channels, not configuration.
    const env = profile.env ?? {};
    for (const [key, value] of Object.entries(env)) {
      if (key !== "EXPO_PUBLIC_MADRASTI_VARIANT")
        problems.push(`eas.json: profile ${name} env ${key} is not allowlisted in eas.json`);
      else if (value !== name)
        problems.push(`eas.json: profile ${name} variant env must equal the profile name`);
    }
    if ((name === "lite" || name === "modern") && !env.EXPO_PUBLIC_MADRASTI_VARIANT)
      problems.push(`eas.json: profile ${name} must set EXPO_PUBLIC_MADRASTI_VARIANT`);
    for (const platform of ["android", "ios"]) {
      const spec = profile[platform];
      if (!isMap(spec)) {
        problems.push(`eas.json: profile ${name} ${platform} must be a mapping`);
        continue;
      }
      const allowed =
        platform === "android" ? ["buildType", "image", "gradleCommand"] : ["image", "simulator"];
      for (const key of Object.keys(spec))
        if (!allowed.includes(key))
          problems.push(`eas.json: profile ${name} ${platform}.${key} is not allowlisted`);
      const image = String(spec.image ?? "");
      if (platform === "android") {
        const match = image.match(ANDROID_IMAGE);
        if (!match)
          problems.push(`eas.json: profile ${name} android.image must be a full pinned image name`);
        else if (context.expoMajor && Number(match[4]) !== context.expoMajor)
          problems.push(
            `eas.json: profile ${name} android image sdk-${match[4]} does not match Expo SDK ${context.expoMajor}`,
          );
        if (spec.buildType !== expected.buildType)
          problems.push(
            `eas.json: profile ${name} android.buildType must be ${expected.buildType}`,
          );
        if (EXPECTED_GRADLE_COMMAND[name]) {
          if (spec.gradleCommand !== EXPECTED_GRADLE_COMMAND[name])
            problems.push(
              `eas.json: profile ${name} gradleCommand must be exactly the pinned command`,
            );
        } else if (spec.gradleCommand !== undefined)
          problems.push(`eas.json: profile ${name} must not set gradleCommand`);
      } else if (!IOS_IMAGE.test(image)) {
        problems.push(`eas.json: profile ${name} ios.image must be a full pinned image name`);
      }
    }
  }
  // Runtime identity (app.json): version, runtimeVersion policy,
  // package and the single INTERNET permission are pinned together,
  // so an OTA/runtime or permission drift is a gate failure, not a
  // store-review surprise.
  if (context.appJson && context.expoPkg) {
    const expo = context.appJson.expo ?? {};
    if (expo.version !== context.expoPkg.version)
      problems.push("app.json: expo.version must equal expo/package.json version");
    if (JSON.stringify(expo.runtimeVersion) !== JSON.stringify({ policy: "appVersion" }))
      problems.push('app.json: runtimeVersion must stay exactly { policy: "appVersion" }');
    if (expo.android?.package !== "app.madrasti.school")
      problems.push("app.json: android.package must stay app.madrasti.school");
    if (
      JSON.stringify(expo.android?.permissions) !== JSON.stringify(["android.permission.INTERNET"])
    )
      problems.push("app.json: android.permissions must be exactly [INTERNET]");
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Packages (pentest-5: إحكام-فاحص-الحزم-EAS + التقليم)
// ---------------------------------------------------------------------------

export const PRUNED_DEPENDENCIES = ["expo-dev-client", "drizzle-orm", "drizzle-kit"];
export const EXPECTED_OVERRIDES = {
  root: {
    rolldown: "1.5.0",
    "shell-quote": ">=1.11.0 <2.0.0",
    "cross-spawn": "7.1.2",
    esbuild: "0.28.2",
  },
  expo: {
    "@expo/fingerprint": { minimatch: "^11.0.8" },
    "css-select": "^7.0.0",
  },
};

function checkDependencySpecifiers(label, pkg, problems) {
  for (const section of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ])
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      if (
        /^(file|link|portal|workspace|git\+|https?|github|gitlab|bitbucket|npm):/.test(
          String(spec),
        ) ||
        /^[^@\s]+\/[^@\s]+$/.test(String(spec))
      )
        problems.push(`${label}: dependency ${name} uses a non-registry specifier ${spec}`);
      if (PRUNED_DEPENDENCIES.includes(name))
        problems.push(`pruned dependency reintroduced: ${name}`);
    }
}

export function checkPackages(rootPkg, expoPkg, locks = {}) {
  const problems = [];
  checkDependencySpecifiers("package.json", rootPkg, problems);
  checkDependencySpecifiers("expo/package.json", expoPkg, problems);
  for (const [label, pkg] of [
    ["package.json", rootPkg],
    ["expo/package.json", expoPkg],
  ]) {
    if (JSON.stringify(pkg.trustedDependencies ?? null) !== "[]")
      problems.push(`${label}: trustedDependencies must be [] (no install scripts)`);
    if (pkg.patchedDependencies !== undefined)
      problems.push(`${label}: patchedDependencies is forbidden outside the supply gate`);
    if (pkg.workspaces !== undefined)
      problems.push(`${label}: workspaces is forbidden (lockfile scope must stay explicit)`);
  }
  // Overrides change what actually installs; they are pinned exactly
  // so a new override is a reviewed gate change, not a silent edit.
  if (JSON.stringify(rootPkg.overrides ?? null) !== JSON.stringify(EXPECTED_OVERRIDES.root))
    problems.push("package.json: overrides must equal the pinned supply-gate set");
  if (JSON.stringify(expoPkg.overrides ?? null) !== JSON.stringify(EXPECTED_OVERRIDES.expo))
    problems.push("expo/package.json: overrides must equal the pinned supply-gate set");
  if (rootPkg.packageManager !== "bun@1.4.4")
    problems.push("package.json: packageManager must stay pinned to bun@1.4.4");
  if (expoPkg.scripts?.test !== "node ../scripts/assemble-fonts.mjs && bun test")
    problems.push(
      "expo/package.json: test script must assemble the fonts-src fonts, then discovery-based `bun test`, not a manual file list",
    );
  // EAS build hooks run on the build worker with project secrets in
  // scope; only the font assembly + icon generation pre-install hook
  // is allowlisted, with its exact command.
  for (const [label, pkg] of [
    ["package.json", rootPkg],
    ["expo/package.json", expoPkg],
  ])
    for (const [script, command] of Object.entries(pkg.scripts ?? {})) {
      if (!script.startsWith("eas-build-")) continue;
      if (
        label !== "expo/package.json" ||
        script !== "eas-build-pre-install" ||
        command !== "node ../scripts/assemble-fonts.mjs && node scripts/generate-icon.mjs"
      )
        problems.push(`${label}: EAS build hook ${script} is not allowlisted`);
    }
  if (
    JSON.stringify(expoPkg.expo?.install?.exclude ?? null) !==
    JSON.stringify(["expo-app-intents", "expo-widgets"])
  )
    problems.push("expo/package.json: expo.install.exclude must stay pinned");
  // Pruned dependencies must stay out of the lockfiles too, not just
  // the manifests: a transitive reintroduction is still shipped code.
  for (const [label, lockText] of Object.entries(locks))
    for (const name of PRUNED_DEPENDENCIES)
      if (lockText.includes(`"${name}@`) || lockText.includes(`"${name}": [`))
        problems.push(`${label}: pruned dependency ${name} present in lockfile`);
  return problems;
}

// ---------------------------------------------------------------------------
// Gate discovery (pentest-5: سدّ-اكتشاف-البوابات)
// ---------------------------------------------------------------------------

// Every gate script on disk must be wired somewhere provable: the
// quality chain, or the release path (check-apk, invoked by the
// operator before publishing, named in docs/launch-runbook.md).
export const GATE_REGISTRY = {
  "audit-deps.mjs": "quality",
  "check-build.mjs": "quality",
  "check-docs.mjs": "quality",
  "check-sql-source.mjs": "quality",
  "check-supply.mjs": "quality",
  "check-apk.mjs": "release",
};

export function expandScriptChain(scripts, entry) {
  const bodies = [];
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name) || !scripts[name]) return;
    seen.add(name);
    bodies.push(scripts[name]);
    for (const match of scripts[name].matchAll(/bun run ([\w:-]+)/g)) visit(match[1]);
  };
  visit(entry);
  return bodies.join("\n");
}

export function checkGateDiscovery(rootPkg, scriptFiles) {
  const problems = [];
  const gates = scriptFiles.filter((f) => /^check-.*\.mjs$/.test(f) || f === "audit-deps.mjs");
  for (const gate of gates)
    if (!GATE_REGISTRY[gate])
      problems.push(`scripts/${gate}: gate script is not in the supply-gate registry (unwired)`);
  for (const gate of Object.keys(GATE_REGISTRY))
    if (!scriptFiles.includes(gate))
      problems.push(`scripts/${gate}: registered gate script is missing from disk`);
  const quality = expandScriptChain(rootPkg.scripts ?? {}, "quality");
  for (const [gate, where] of Object.entries(GATE_REGISTRY)) {
    if (where === "quality" && !quality.includes(`scripts/${gate}`))
      problems.push(`scripts/${gate}: registered as a quality gate but not wired into quality`);
    if (where === "release" && !(rootPkg.scripts?.["check:apk"] ?? "").includes(`scripts/${gate}`))
      problems.push(`scripts/${gate}: release gate must be wired as the check:apk script`);
  }
  // Script tests are discovered, not hand-listed: the test:scripts
  // command must name exactly the *.test.mjs files on disk, so a new
  // gate test cannot be silently skipped.
  const testFiles = scriptFiles.filter((f) => f.endsWith(".test.mjs")).sort();
  // Exact command form: a substring match would let
  // `echo scripts/gates.test.mjs ...` pass without running tests.
  const command = rootPkg.scripts?.["test:scripts"] ?? "";
  const listed = command.startsWith("node --test ")
    ? command
        .slice("node --test ".length)
        .trim()
        .split(/\s+/)
        .map((f) => f.replace(/^scripts\//, ""))
        .sort()
    : [];
  if (
    !/^node --test( scripts\/[\w.-]+\.test\.mjs)+$/.test(command) ||
    JSON.stringify(testFiles) !== JSON.stringify(listed)
  )
    problems.push(
      `test:scripts must list exactly the discovered script tests (${testFiles.join(", ")})`,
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
  // The stale docs template ordered operators to move it into
  // .github/workflows unchanged; it is deleted, and its return (or
  // any workflow-shaped YAML under docs/) fails this gate.
  const walkDocs = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walkDocs(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (/\.ya?ml$/.test(entry.name))
        problems.push(
          `docs/${prefix}${entry.name}: workflow YAML under docs/ is forbidden (one truth in .github/workflows)`,
        );
    }
  };
  walkDocs(join(root, "docs"), "");
  for (const file of readdirSync(join(root, "scripts")).filter(
    (f) => f.endsWith(".sh") || f === "pre-commit",
  )) {
    // Sanitized env: BASH_ENV is a code-execution channel even for
    // `bash -n` in some builds; only PATH passes (pentest-5).
    const result = spawnSync("bash", ["-n", join(root, "scripts", file)], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    });
    if (result.status !== 0)
      problems.push(`scripts/${file}: bash -n failed: ${result.stderr.trim()}`);
  }
  const expoPkg = readJson("expo/package.json");
  const expoMajor = Number(String(expoPkg.dependencies?.expo ?? "").match(/(\d+)\./)?.[1] ?? 0);
  problems.push(
    ...checkEas(readJson("expo/eas.json"), {
      appJson: readJson("expo/app.json"),
      expoPkg,
      expoMajor,
    }),
  );
  problems.push(
    ...checkPackages(readJson("package.json"), expoPkg, {
      "bun.lock": read("bun.lock"),
      "expo/bun.lock": read("expo/bun.lock"),
    }),
  );
  const scriptFiles = [];
  const walkScripts = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walkScripts(join(dir, entry.name), `${prefix}${entry.name}/`);
      else scriptFiles.push(`${prefix}${entry.name}`);
    }
  };
  walkScripts(join(root, "scripts"), "");
  problems.push(...checkGateDiscovery(readJson("package.json"), scriptFiles));
  if (!read("docs/launch-runbook.md").includes("check:apk"))
    problems.push("docs/launch-runbook.md: release path must name the check:apk gate");
  const expoTests = discoverExpoTests();
  if (expoTests.length === 0) problems.push("expo: no test files discovered");
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-supply: ${problem}`);
    console.error(`Supply check failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(
    `Supply check passed: ${workflows.length} workflow(s) parsed structurally, eas pins, ` +
      `shell syntax, gate discovery, ${expoTests.length} expo test files discovered.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
