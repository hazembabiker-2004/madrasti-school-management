// Actual-APK verification for a measured release build (wave333
// supply-4/5; wave337 pentest-5 إكمال-فحص-APK-الفعلي): eas.json
// gradleCommand flags are intent, not proof. This parses
// `aapt2 dump badging` + `apksigner verify --verbose --print-certs`
// output for the real file and fails closed on any mismatch:
// package, versionName AND the exact expected versionCode, minSdk
// per variant (lite 26, modern 30), pinned targetSdk, the exact
// merged permission set (INTERNET from app.json plus the normal
// VIBRATE/USE_BIOMETRIC/USE_FINGERPRINT library permissions and the
// app's own signature-level DYNAMIC_RECEIVER permission — the set
// measured on the published 1.2.0 APKs; any drift fails closed),
// native ABIs,
// non-debuggable, exactly one signer, signature schemes v2+v3
// present and v1 absent (a v1-only or extra-signer APK is not the
// release artifact), signing-certificate SHA-256, and the canonical
// filename madrasti-<variant>-<version>.apk. Publishing is bound to
// this gate in docs/launch-runbook.md: no APK is linked for
// download unless this check passed on that exact file. This script
// verifies a file it is given; it never claims a build happened.
//
// Usage:
//   node scripts/check-apk.mjs <lite|modern> <path.apk> \
//     --version <versionName> --version-code <int> \
//     --cert-sha256 <64hex> [--aapt2 <bin>] [--apksigner <bin>]
import { spawnSync } from "node:child_process";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

export const APK_VARIANTS = {
  lite: { minSdk: 26, abis: ["arm64-v8a", "armeabi-v7a"] },
  modern: { minSdk: 30, abis: ["arm64-v8a"] },
};
export const EXPECTED_PACKAGE = "app.madrasti.school";
// Pinned with the Expo SDK 58 image in eas.json (compile/target 37,
// as measured on the published 1.2.0 APKs); a targetSdk drift
// changes Android behaviour enforcement and must be a reviewed bump.
export const EXPECTED_TARGET_SDK = 37;
// Exact merged-manifest permission set, measured on the published
// 1.2.0 APKs: INTERNET is the only permission app.json requests;
// VIBRATE (haptics) and USE_BIOMETRIC/USE_FINGERPRINT (secure store)
// are normal-protection library permissions, and
// DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION is the app's own
// signature-level permission from AndroidX. Pinning the exact set
// keeps any new permission a reviewed change.
export const EXPECTED_PERMISSIONS = [
  "android.permission.INTERNET",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "android.permission.VIBRATE",
  "app.madrasti.school.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
];

export function parseBadging(text) {
  const pkg = text.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/);
  // aapt2 prints minSdkVersion:'26' (older build-tools: sdkVersion).
  const sdk = text.match(/(?:minSdkVersion|sdkVersion):'(\d+)'/);
  const target = text.match(/targetSdkVersion:'(\d+)'/);
  const native = text.match(/native-code:((?: '[^']+')+)/);
  const permissions = [...text.matchAll(/^uses-permission: name='([^']+)'/gm)].map((m) => m[1]);
  const maxSdkPermissions = [...text.matchAll(/^uses-permission-sdk-23: name='([^']+)'/gm)].map(
    (m) => m[1],
  );
  return {
    packageName: pkg?.[1] ?? null,
    versionCode: pkg ? Number(pkg[2]) : null,
    versionName: pkg?.[3] ?? null,
    minSdk: sdk ? Number(sdk[1]) : null,
    targetSdk: target ? Number(target[1]) : null,
    abis: native ? [...native[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort() : [],
    permissions: [...permissions, ...maxSdkPermissions].sort(),
    debuggable: /^application-debuggable$/m.test(text),
    launchableActivity: text.match(/launchable-activity: name='([^']+)'/)?.[1] ?? null,
  };
}

export function parseCertSha256(text) {
  // build-tools <=36: "Signer #1 certificate SHA-256 digest: …";
  // build-tools 37: "V3.0 Signer: certificate SHA-256 digest: …".
  const match =
    text.match(/Signer #1 certificate SHA-256 digest: ([0-9a-fA-F:]+)/) ??
    text.match(/V3\.0 Signer: certificate SHA-256 digest: ([0-9a-fA-F:]+)/);
  return match ? match[1].replaceAll(":", "").toLowerCase() : null;
}

// apksigner --verbose: scheme lines plus the signer count. Every
// field must be present and parseable; absence is a failure, never
// a default (fail closed on a format change).
export function parseSignerInfo(text) {
  const scheme = (label) => {
    const match = text.match(
      new RegExp(`Verified using ${label} scheme \\([^)]*\\): (true|false)`),
    );
    return match ? match[1] === "true" : null;
  };
  const count = text.match(/Number of signers: (\d+)/);
  const certLines = [...text.matchAll(/Signer #(\d+) certificate SHA-256 digest:/g)].map((m) =>
    Number(m[1]),
  );
  // build-tools 37 names the single v3 signer "V3.0 Signer:" instead
  // of "Signer #1"; it is signer 1 (the signer count line above is
  // still required and checked separately).
  if (certLines.length === 0 && /V3\.0 Signer: certificate SHA-256 digest:/.test(text))
    certLines.push(1);
  return {
    schemes: {
      v1: scheme("v1"),
      v2: scheme("v2"),
      v3: scheme("v3"),
      v31: scheme("v3\\.1"),
      v4: scheme("v4"),
    },
    signerCount: count ? Number(count[1]) : null,
    certSigners: certLines,
    certSha256: parseCertSha256(text),
  };
}

export function verifyApk({
  variant,
  fileName,
  badging,
  certSha256,
  signerInfo,
  version,
  versionCode,
  expectedCert,
}) {
  const problems = [];
  const spec = APK_VARIANTS[variant];
  if (!spec) return [`unknown variant ${variant}`];
  if (badging.packageName !== EXPECTED_PACKAGE)
    problems.push(`package ${badging.packageName} != ${EXPECTED_PACKAGE}`);
  if (badging.versionName !== version)
    problems.push(`versionName ${badging.versionName} != ${version}`);
  if (!Number.isInteger(versionCode) || versionCode <= 0)
    problems.push("expected versionCode must be given (--version-code) and positive");
  else if (badging.versionCode !== versionCode)
    problems.push(`versionCode ${badging.versionCode} != expected ${versionCode}`);
  if (badging.minSdk !== spec.minSdk)
    problems.push(`minSdk ${badging.minSdk} != ${spec.minSdk} for ${variant}`);
  if (badging.targetSdk !== EXPECTED_TARGET_SDK)
    problems.push(`targetSdk ${badging.targetSdk} != pinned ${EXPECTED_TARGET_SDK}`);
  if (JSON.stringify(badging.permissions) !== JSON.stringify([...EXPECTED_PERMISSIONS].sort()))
    problems.push(
      `permissions [${(badging.permissions ?? []).join(", ")}] != exactly [${EXPECTED_PERMISSIONS.join(", ")}]`,
    );
  if (JSON.stringify(badging.abis) !== JSON.stringify([...spec.abis].sort()))
    problems.push(`native ABIs ${badging.abis.join(",")} != ${spec.abis.join(",")}`);
  if (badging.debuggable) problems.push("APK is debuggable");
  if (!badging.launchableActivity) problems.push("no launchable activity in badging");
  // Signer identity: exactly one signer, v2+v3 schemes, no v1.
  if (!signerInfo) problems.push("apksigner verbose output not parsed (signerInfo missing)");
  else {
    if (signerInfo.signerCount !== 1)
      problems.push(`signer count ${signerInfo.signerCount} != 1 (extra signer refused)`);
    if (JSON.stringify(signerInfo.certSigners) !== JSON.stringify([1]))
      problems.push(
        `certificate signer lines [${(signerInfo.certSigners ?? []).join(", ")}] != exactly [1]`,
      );
    if (signerInfo.schemes?.v2 !== true) problems.push("signature scheme v2 is not verified");
    if (signerInfo.schemes?.v3 !== true) problems.push("signature scheme v3 is not verified");
    if (signerInfo.schemes?.v1 !== false)
      problems.push("signature scheme v1 must be absent (JAR signing is not accepted)");
  }
  if (!/^[0-9a-f]{64}$/.test(certSha256 ?? ""))
    problems.push("signing certificate SHA-256 not parsed");
  else if (!/^[0-9a-f]{64}$/.test(expectedCert ?? ""))
    problems.push("expected certificate fingerprint must be given (--cert-sha256, 64 hex)");
  else if (certSha256 !== expectedCert.toLowerCase())
    problems.push("signing certificate does not match the pinned fingerprint");
  if (fileName !== `madrasti-${variant}-${version}.apk`)
    problems.push(`filename ${fileName} != madrasti-${variant}-${version}.apk`);
  return problems;
}

function run(bin, args) {
  // Sanitized env (pentest-5): the SDK tools inherit PATH only, so
  // JAVA_TOOL_OPTIONS/NODE_OPTIONS-style preload channels in the
  // operator shell cannot alter the verdict.
  const result = spawnSync(bin, args, {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
  });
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
  const versionCode = Number(flag("--version-code"));
  const expectedCert = flag("--cert-sha256");
  if (!variant || !apk || !version || !flag("--version-code") || !expectedCert) {
    console.error(
      "Usage: node scripts/check-apk.mjs <lite|modern> <path.apk> --version <v> " +
        "--version-code <int> --cert-sha256 <64hex>",
    );
    process.exit(2);
  }
  const badging = parseBadging(run(flag("--aapt2") ?? "aapt2", ["dump", "badging", apk]));
  // --min-sdk-version 24 forces apksigner to actually verify the v2
  // block: with the modern variant's manifest minSdk 30 it reports
  // "v2: false" (not needed at that level) even though the v2 block
  // is present and valid, which would fail this gate on a good APK.
  const signerInfo = parseSignerInfo(
    run(flag("--apksigner") ?? "apksigner", [
      "verify",
      "--verbose",
      "--print-certs",
      "--min-sdk-version",
      "24",
      apk,
    ]),
  );
  const problems = verifyApk({
    variant,
    fileName: basename(apk),
    badging,
    certSha256: signerInfo.certSha256,
    signerInfo,
    version,
    versionCode,
    expectedCert,
  });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-apk: ${problem}`);
    process.exit(1);
  }
  console.log(
    `check-apk passed: ${variant} ${version} (${versionCode}) minSdk=${badging.minSdk} ` +
      `targetSdk=${badging.targetSdk} permissions=[${badging.permissions.join(",")}] ` +
      `schemes=v2+v3 signers=1 cert=${signerInfo.certSha256.slice(0, 12)}…`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
