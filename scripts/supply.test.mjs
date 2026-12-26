// Wave333 supply-chain/configuration closures (صقر الثغرة 1-10).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { lockedPackages } from "./audit-deps.mjs";
import { parseBadging, parseCertSha256, verifyApk } from "./check-apk.mjs";
import { sanitizedBuildEnv } from "./check-build.mjs";
import { checkEas, checkPackages, checkWorkflowText } from "./check-supply.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const readJson = (path) => JSON.parse(read(path));

describe("supply-1/3 workflow secret placement and install flags", () => {
  it("logo-sweep keeps the secret in the sweep step only", () => {
    const text = read(".github/workflows/logo-sweep.yml");
    assert.deepEqual(checkWorkflowText("logo-sweep.yml", text), []);
    assert.equal(text.match(/secrets\./g)?.length, 1);
  });
  it("rejects a job-level secret and an unflagged install", () => {
    const bad = [
      "permissions:",
      "  contents: read",
      "jobs:",
      "  sweep:",
      "    runs-on: ubuntu-24.04",
      "    env:",
      "      KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}",
      "    steps:",
      "      - run: bun install --frozen-lockfile --cwd expo",
    ].join("\n");
    const problems = checkWorkflowText("bad.yml", bad);
    assert.ok(problems.some((p) => p.includes("secret outside a step env")));
    assert.ok(problems.some((p) => p.includes("--ignore-scripts")));
  });
});

describe("supply-2 sweep destination guard", () => {
  const body = read("scripts/sweep-logo-orphans.ts");
  it("refuses redirects and non-default ports", () => {
    assert.match(body, /redirect: "error"/);
    assert.match(body, /parsed\.port !== ""/);
  });
});

describe("supply-4/5 APK guard and eas pins", () => {
  const badging = parseBadging(
    [
      "package: name='app.madrasti.school' versionCode='7' versionName='1.2.0'",
      "sdkVersion:'26'",
      "targetSdkVersion:'35'",
      "native-code: 'arm64-v8a' 'armeabi-v7a'",
    ].join("\n"),
  );
  const cert = "a".repeat(64);
  it("accepts a matching lite APK and rejects mismatches", () => {
    const ok = {
      variant: "lite",
      fileName: "madrasti-lite-1.2.0.apk",
      badging,
      certSha256: cert,
      version: "1.2.0",
      expectedCert: cert,
    };
    assert.deepEqual(verifyApk(ok), []);
    assert.ok(verifyApk({ ...ok, variant: "modern" }).length >= 2);
    assert.ok(verifyApk({ ...ok, fileName: "app.apk" }).some((p) => p.includes("filename")));
    assert.ok(
      verifyApk({ ...ok, expectedCert: "b".repeat(64) }).some((p) => p.includes("certificate")),
    );
    assert.ok(
      verifyApk({ ...ok, badging: { ...badging, debuggable: true } }).some((p) =>
        p.includes("debuggable"),
      ),
    );
  });
  it("parses the apksigner certificate digest", () => {
    assert.equal(
      parseCertSha256(`Signer #1 certificate SHA-256 digest: ${"AB:".repeat(31)}AB`),
      "ab".repeat(32),
    );
  });
  it("eas.json is pinned and schema-clean", () => {
    assert.deepEqual(checkEas(readJson("expo/eas.json")), []);
  });
});

describe("supply-6 metro cache confinement", () => {
  const body = read("expo/metro.config.js");
  it("deletes only marker-stamped real directories", () => {
    assert.match(body, /\.madrasti-metro-gen/);
    assert.match(body, /isSymbolicLink/);
    assert.match(body, /METRO_CACHE_ROOT is too broad/);
  });
});

describe("supply-7/8 pruned deps, discovery, lock count", () => {
  it("pruned dependencies stay out and expo tests are discovered", () => {
    assert.deepEqual(checkPackages(readJson("package.json"), readJson("expo/package.json")), []);
  });
  it("lock parser fails closed on a count mismatch", () => {
    const lock =
      '{\n  "packages": {\n    "react": ["react@19.0.0", "", {}, "sha512-x"],\n    "broken": ["not-a-version", "", {}, "sha512-y"]\n  }\n}';
    assert.throws(() => lockedPackages(lock), /count mismatch/);
    const good = '{\n  "packages": {\n    "react": ["react@19.0.0", "", {}, "sha512-x"]\n  }\n}';
    assert.deepEqual(lockedPackages(good), [{ name: "react", version: "19.0.0" }]);
  });
});

describe("supply-9 hardening plugin", () => {
  it("release debuggable cannot be bypassed by comments or debug", async () => {
    const { createRequire } = await import("node:module");
    const plugin = createRequire(import.meta.url)("../expo/plugins/with-madrasti-hardening.js");
    const gradle = [
      "// debuggable false",
      "android { buildTypes {",
      "  debug { debuggable true }",
      "  release { debuggable true",
      "    minifyEnabled true }",
      "} }",
    ].join("\n");
    const out = plugin.__test.applyAppBuildGradle(gradle);
    const release = out.slice(out.indexOf("release"));
    assert.match(release, /debuggable false/);
    assert.doesNotMatch(release, /debuggable true/);
    assert.equal(plugin.__test.applyAppBuildGradle(out), out);
    const plist = plugin.__test.applyInfoPlist({
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true, NSAllowsArbitraryLoads: true },
    });
    assert.equal(plist.NSAppTransportSecurity.NSAllowsLocalNetworking, false);
    assert.equal(plist.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
  });
});

describe("supply-10 build environment sanitization", () => {
  it("drops secrets, keeps allowlist and VITE_* only", () => {
    const env = sanitizedBuildEnv({
      PATH: "/usr/bin",
      SUPABASE_SERVICE_ROLE_KEY: "x",
      AWS_SECRET_ACCESS_KEY: "y",
      VITE_SUPABASE_URL: "https://example.invalid",
      RANDOM: "z",
    });
    assert.equal(env.PATH, "/usr/bin");
    assert.equal(env.VITE_SUPABASE_URL, "https://example.invalid");
    assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, undefined);
    assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(env.RANDOM, undefined);
    assert.equal(env.NODE_ENV, "production");
  });
});
