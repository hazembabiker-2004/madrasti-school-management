// Actual-APK verification for a measured release build (wave333
// supply-4/5): eas.json gradleCommand flags are intent, not proof.
// This parses `aapt2 dump badging` + `apksigner verify --print-certs`
// output for the real file and fails closed on any mismatch:
// package, versionName/Code, minSdk per variant (lite 26, modern 30),
// native ABIs, non-debuggable, signing-certificate SHA-256, and the
// canonical filename madrasti-<variant>-<version>.apk.
//
// Usage:
//   node scripts/check-apk.mjs <lite|modern> <path.apk> \
//     --version <versionName> --cert-sha256 <64hex> [--aapt2 <bin>] [--apksigner <bin>]
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

export const APK_VARIANTS = {
  lite: { minSdk: 26, abis: ["arm64-v8a", "armeabi-v7a"] },
  modern: { minSdk: 30, abis: ["arm64-v8a"] },
};
export const EXPECTED_PACKAGE = "app.madrasti.school";

export function parseBadging(text) {
  const pkg = text.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/);
  const sdk = text.match(/sdkVersion:'(\d+)'/);
  const target = text.match(/targetSdkVersion:'(\d+)'/);
  const native = text.match(/native-code:((?: '[^']+')+)/);
  return {
    packageName: pkg?.[1] ?? null,
    versionCode: pkg ? Number(pkg[2]) : null,
    versionName: pkg?.[3] ?? null,
    minSdk: sdk ? Number(sdk[1]) : null,
    targetSdk: target ? Number(target[1]) : null,
    abis: native ? [...native[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort() : [],
    debuggable: /^application-debuggable$/m.test(text),
  };
}

export function parseCertSha256(text) {
  const match = text.match(/Signer #1 certificate SHA-256 digest: ([0-9a-fA-F:]+)/);
  return match ? match[1].replaceAll(":", "").toLowerCase() : null;
}

export function verifyApk({ variant, fileName, badging, certSha256, version, expectedCert }) {
  const problems = [];
  const spec = APK_VARIANTS[variant];
  if (!spec) return [`unknown variant ${variant}`];
  if (badging.packageName !== EXPECTED_PACKAGE)
    problems.push(`package ${badging.packageName} != ${EXPECTED_PACKAGE}`);
  if (badging.versionName !== version)
    problems.push(`versionName ${badging.versionName} != ${version}`);
  if (!Number.isInteger(badging.versionCode) || badging.versionCode <= 0)
    problems.push("versionCode missing or not positive");
  if (badging.minSdk !== spec.minSdk)
    problems.push(`minSdk ${badging.minSdk} != ${spec.minSdk} for ${variant}`);
  if (JSON.stringify(badging.abis) !== JSON.stringify([...spec.abis].sort()))
    problems.push(`native ABIs ${badging.abis.join(",")} != ${spec.abis.join(",")}`);
  if (badging.debuggable) problems.push("APK is debuggable");
  if (!/^[0-9a-f]{64}$/.test(certSha256 ?? ""))
    problems.push("signing certificate SHA-256 not parsed");
  else if (expectedCert && certSha256 !== expectedCert.toLowerCase())
    problems.push("signing certificate does not match the pinned fingerprint");
  if (fileName !== `madrasti-${variant}-${version}.apk`)
    problems.push(`filename ${fileName} != madrasti-${variant}-${version}.apk`);
  return problems;
}

function run(bin, args) {
  const result = spawnSync(bin, args, { encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`${bin} ${args.join(" ")} failed: ${result.stderr?.trim()}`);
  return `${result.stdout}\n${result.stderr}`;
}

function main(argv) {
  const [variant, apk, ...rest] = argv;
  const flag = (name) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const version = flag("--version");
  const expectedCert = flag("--cert-sha256");
  if (!variant || !apk || !version || !expectedCert) {
    console.error(
      "Usage: node scripts/check-apk.mjs <lite|modern> <path.apk> --version <v> --cert-sha256 <64hex>",
    );
    process.exit(2);
  }
  const badging = parseBadging(run(flag("--aapt2") ?? "aapt2", ["dump", "badging", apk]));
  const certSha256 = parseCertSha256(
    run(flag("--apksigner") ?? "apksigner", ["verify", "--print-certs", apk]),
  );
  const problems = verifyApk({
    variant,
    fileName: basename(apk),
    badging,
    certSha256,
    version,
    expectedCert,
  });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-apk: ${problem}`);
    process.exit(1);
  }
  console.log(
    `check-apk passed: ${variant} ${version} minSdk=${badging.minSdk} ` +
      `versionCode=${badging.versionCode} cert=${certSha256.slice(0, 12)}…`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
