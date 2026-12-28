// Madrasti native hardening (wave319 tasks 7-14).
//
// Honest limits: this raises the cost of casual extraction and network
// interception; it is not absolute protection. No root/jailbreak
// detection is claimed (unreliable without a native library) and no
// certificate pinning is configured (that needs server fingerprints
// plus a rotation plan). Real authorization stays server-side
// (RLS/RBAC); nothing here replaces it.
const fs = require("fs");
const path = require("path");
// Required lazily inside withMadrastiHardening so the pure transforms
// below stay unit-testable without the Expo plugin runtime installed.

// Task 8+9: no cleartext anywhere, and only system CAs are trusted in
// release (a user-installed or MITM-proxy CA is rejected). There is
// deliberately no <debug-overrides>: debug builds follow the same rule.
const NETWORK_SECURITY_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

// Task 7 (Android 11- backup rules): exclude every domain so cloud
// backup and device-to-device transfer carry nothing, even though
// allowBackup=false already disables both.
const BACKUP_RULES = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
  <exclude domain="root" path="." />
  <exclude domain="file" path="." />
  <exclude domain="database" path="." />
  <exclude domain="sharedpref" path="." />
  <exclude domain="external" path="." />
</full-backup-content>
`;

// Task 7 (Android 12+ data extraction rules): same exclusion for
// cloud backup and device transfer.
const DATA_EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </device-transfer>
</data-extraction-rules>
`;

const XML_RESOURCES = {
  "network_security_config.xml": NETWORK_SECURITY_CONFIG,
  "backup_rules.xml": BACKUP_RULES,
  "data_extraction_rules.xml": DATA_EXTRACTION_RULES,
};

// Tasks 7, 8: manifest attributes pointing at the XML resources above.
function applyAndroidManifest(manifest) {
  const applications = manifest.manifest?.application ?? [];
  if (applications.length !== 1)
    throw new Error(
      `with-madrasti-hardening: expected exactly one application in AndroidManifest, got ${applications.length}`,
    );
  const application = applications[0];
  application.$ = application.$ ?? {};
  // A tools:replace naming a hardened attribute would let a library
  // manifest merge win over the values set below; refuse the shape
  // instead of silently shipping the weaker merge (pentest-5).
  const replace = application.$["tools:replace"] ?? "";
  for (const attr of ["android:allowBackup", "android:debuggable", "android:usesCleartextTraffic"])
    if (replace.includes(attr))
      throw new Error(`with-madrasti-hardening: tools:replace weakens ${attr}; refusing`);
  application.$["android:allowBackup"] = "false";
  application.$["android:fullBackupContent"] = "@xml/backup_rules";
  application.$["android:dataExtractionRules"] = "@xml/data_extraction_rules";
  application.$["android:usesCleartextTraffic"] = "false";
  application.$["android:debuggable"] = "false";
  application.$["android:networkSecurityConfig"] = "@xml/network_security_config";
  return manifest;
}

// Tasks 11, 12 (Android): R8 minify + resource shrinking in release
// builds (code obfuscation), and Hermes bytecode explicitly on.
// Build weight (docs/build-size.md): R8 full mode shrinks dex
// further than the default compatibility mode, and PNG crunching
// recompresses launcher/resource PNGs — both are build-time only,
// no feature or runtime behavior changes. Full mode is the one to
// watch at the next APK rebuild: reflection-heavy paths (Expo
// modules, SQLite, secure store) must pass the device feature pass
// before the smaller APK ships.
const GRADLE_PROPERTIES = {
  hermesEnabled: "true",
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
  "android.enableR8.fullMode": "true",
  "android.enablePngCrunchInReleaseBuilds": "true",
};

function applyGradleProperties(items) {
  const next = items.filter(
    (item) =>
      item.type !== "property" ||
      !Object.prototype.hasOwnProperty.call(GRADLE_PROPERTIES, item.key),
  );
  for (const [key, value] of Object.entries(GRADLE_PROPERTIES)) {
    next.push({ type: "property", key, value });
  }
  return next;
}

// Task 10: debuggable=false stated explicitly in the release build
// type, so the merged release manifest is never debuggable. The debug
// build type is left alone so development debugging keeps working.
function applyAppBuildGradle(contents) {
  // Brace-matched parse (wave333 supply-9; wave337 pentest-5):
  // comments AND string literals are blanked (length-preserving)
  // for structure detection, so a "buildTypes {" inside a comment
  // or string cannot anchor the transform, and braces inside
  // strings cannot corrupt block matching. Inside release, every
  // debuggable form is removed — line-anchored or inline
  // (`release { debuggable true }`), Groovy (`debuggable true`) or
  // Kotlin-DSL (`debuggable = true`, `isDebuggable = true`) — then
  // exactly one `debuggable false` is inserted and the result is
  // re-verified: any surviving debuggable assignment other than
  // that one fails the build instead of shipping open.
  const stripped = contents
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => " ".repeat(m.length));
  const block = (text, name, from = 0) => {
    const match = new RegExp(`\\b${name}\\s*\\{`).exec(text.slice(from));
    if (!match) return null;
    const open = from + match.index + match[0].length - 1;
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}" && (depth -= 1) === 0) return { open, close: i };
    }
    return null;
  };
  const buildTypesMatches = [...stripped.matchAll(/\bbuildTypes\s*\{/g)];
  if (buildTypesMatches.length !== 1)
    throw new Error(
      `with-madrasti-hardening: expected exactly one buildTypes block, got ${buildTypesMatches.length}`,
    );
  const buildTypes = block(stripped, "buildTypes");
  if (!buildTypes)
    throw new Error("with-madrasti-hardening: no buildTypes block in app/build.gradle");
  const release = block(stripped.slice(0, buildTypes.close), "release", buildTypes.open);
  if (!release)
    throw new Error("with-madrasti-hardening: no release build type in app/build.gradle");
  const innerStripped = stripped.slice(release.open + 1, release.close);
  const debuggableRe =
    /\b(?:setIsDebuggable|setDebuggable)\s*\(\s*(?:true|false)\s*\)|\b(?:isDebuggable|debuggable)\s*(?:\.set\s*\(\s*(?:true|false)\s*\)|=?\s*(?:true|false)\b)/g;
  // Remove assignments by offset from the original text (stripped
  // and original share offsets), latest first.
  let inner = contents.slice(release.open + 1, release.close);
  const removals = [...innerStripped.matchAll(debuggableRe)].map((m) => [m.index, m[0].length]);
  for (const [index, length] of removals.reverse())
    inner = inner.slice(0, index) + inner.slice(index + length);
  inner = inner.replace(/^(\s*\n)+/, "");
  const out =
    contents.slice(0, release.open + 1) +
    "\n            debuggable false\n" +
    inner +
    contents.slice(release.close);
  // Re-verify on the blanked form: exactly one debuggable
  // assignment may survive in release, and it must be false.
  const verifyStripped = out
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => " ".repeat(m.length));
  const verifyTypes = block(verifyStripped, "buildTypes");
  const verifyRelease = block(
    verifyStripped.slice(0, verifyTypes.close),
    "release",
    verifyTypes.open,
  );
  const surviving = [
    ...verifyStripped.slice(verifyRelease.open, verifyRelease.close).matchAll(debuggableRe),
  ].map((m) => m[0].replace(/\s+/g, " "));
  if (surviving.length !== 1 || !/debuggable false$/.test(surviving[0]))
    throw new Error(
      `with-madrasti-hardening: release debuggable verification failed (${surviving.join("; ")})`,
    );
  return out;
}

function applyInfoPlist(plist) {
  const ats = { ...(plist.NSAppTransportSecurity ?? {}) };
  // NSExceptionDomains is a per-domain cleartext/weak-TLS exception
  // table: spreading the template would preserve it wholesale
  // (pentest-5 fail-open). It is deleted, and every NSAllows* key
  // present is forced false, not just the three named before.
  delete ats.NSExceptionDomains;
  for (const key of Object.keys(ats)) if (key.startsWith("NSAllows")) ats[key] = false;
  return {
    ...plist,
    NSAppTransportSecurity: {
      ...ats,
      NSAllowsArbitraryLoads: false,
      NSAllowsArbitraryLoadsInWebContent: false,
      NSAllowsArbitraryLoadsInMedia: false,
      // Explicit false (wave333 supply-9): spreading the template value
      // could keep NSAllowsLocalNetworking=true from a template change.
      NSAllowsLocalNetworking: false,
    },
  };
}

// Wave335 Expo-10: FLAG_SECURE on the main activity window — blocks
// screenshots, screen recording, and the recents thumbnail on Android,
// so student data does not leak through a shared device's gallery or
// app switcher. There is no manifest attribute for this; it is a
// window flag set in MainActivity.onCreate. The transform is pure and
// fails the build loudly if the template anchor moves, rather than
// silently shipping without the flag. iOS has no equivalent public
// API (screenshot blocking is not offered); that limit is documented,
// not papered over.
const FLAG_SECURE_SNIPPET =
  "window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)";

// Blank comments and string/char literals, preserving length and
// newlines, so structural checks see only real code (pentest5): a
// comment or string merely CONTAINING "FLAG_SECURE" (or a fake
// super.onCreate anchor) must not satisfy the transform.
function stripCommentsAndStrings(contents) {
  return contents
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/"(?:\\.|[^"\\\n])*"/g, (m) => " ".repeat(m.length))
    .replace(/'(?:\\.|[^'\\\n])*'/g, (m) => " ".repeat(m.length));
}

const FLAG_SECURE_CALL =
  /\.setFlags\(\s*android\.view\.WindowManager\.LayoutParams\.FLAG_SECURE\s*,\s*android\.view\.WindowManager\.LayoutParams\.FLAG_SECURE\s*\)/;

// Merged pentest5 (expo + supply, wave339 reconciliation): the flag
// call must exist INSIDE the structurally located onCreate body
// (expo), exactly one super.onCreate anchor may exist in the file
// and it must be that body's anchor (supply), any later
// clearFlags(FLAG_SECURE) in the body is removed (expo), and the
// injected result is re-verified structurally before returning.
// Expo SDK 58's Android template still imports and passes
// `DefaultReactActivityDelegate.fabricEnabled`, which React Native
// 0.89.1 removed — a clean prebuild then fails compileReleaseKotlin
// with "Unresolved reference 'fabricEnabled'" (wave-redesign16 APK
// 1.3.0, build-modern2.log). Rewrite it at the source (this plugin
// runs on every prebuild) to the generated BuildConfig flag the
// fixed template uses, instead of patching expo-build by hand.
// Code positions come from the comment/string-blanked copy, so a
// mention in a comment or string is left alone; any surviving real
// reference fails the build loudly rather than shipping broken.
function fixFabricEnabled(contents) {
  const stripped = stripCommentsAndStrings(contents);
  if (!/\bfabricEnabled\b/.test(stripped)) return contents;
  let out = contents;
  const edits = [];
  for (const match of stripped.matchAll(
    /^[ \t]*import[ \t]+[\w.]*\.fabricEnabled[ \t]*;?[ \t]*\r?\n/gm,
  ))
    edits.push([match.index, match[0].length, ""]);
  for (const match of stripped.matchAll(/\bfabricEnabled\b/g)) {
    if (edits.some(([at, len]) => match.index >= at && match.index < at + len)) continue;
    edits.push([match.index, match[0].length, "BuildConfig.IS_NEW_ARCHITECTURE_ENABLED"]);
  }
  for (const [at, len, text] of edits.sort((a, b) => b[0] - a[0]))
    out = out.slice(0, at) + text + out.slice(at + len);
  if (/\bfabricEnabled\b/.test(stripCommentsAndStrings(out)))
    throw new Error(
      "with-madrasti-hardening: fabricEnabled rewrite could not be verified in MainActivity",
    );
  return out;
}

function applyMainActivity(contents) {
  contents = fixFabricEnabled(contents);
  const stripped = stripCommentsAndStrings(contents);
  const anchors = [...stripped.matchAll(/super\.onCreate\s*\(/g)];
  if (anchors.length !== 1) {
    throw new Error(
      `with-madrasti-hardening: expected exactly one super.onCreate anchor in MainActivity, got ${anchors.length}; FLAG_SECURE not applied`,
    );
  }
  const onCreate = /\bonCreate\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/.exec(stripped);
  if (!onCreate) {
    throw new Error(
      "with-madrasti-hardening: no onCreate body in MainActivity; FLAG_SECURE not applied",
    );
  }
  const open = onCreate.index + onCreate[0].length - 1;
  let depth = 0;
  let close = -1;
  for (let i = open; i < stripped.length; i += 1) {
    if (stripped[i] === "{") depth += 1;
    else if (stripped[i] === "}" && (depth -= 1) === 0) {
      close = i;
      break;
    }
  }
  if (close < 0) {
    throw new Error(
      "with-madrasti-hardening: unbalanced onCreate body in MainActivity; FLAG_SECURE not applied",
    );
  }
  const anchorStart = anchors[0].index;
  if (anchorStart < open || anchorStart > close) {
    throw new Error(
      "with-madrasti-hardening: super.onCreate anchor is outside the onCreate body in MainActivity; FLAG_SECURE not applied",
    );
  }
  const body = stripped.slice(open, close);
  if (FLAG_SECURE_CALL.test(body)) {
    // Later clearFlags(FLAG_SECURE) calls in onCreate would undo it;
    // remove every one (offsets from the blanked copy map back).
    let out = contents;
    const clears = [...body.matchAll(/\.clearFlags\([^)]*FLAG_SECURE[^)]*\)/g)].reverse();
    for (const clear of clears) {
      const at = open + clear.index;
      const end = out.indexOf(";", at);
      const lineEnd = out.indexOf("\n", at);
      const removeEnd = end >= 0 && (lineEnd < 0 || end < lineEnd) ? end + 1 : at + clear[0].length;
      out = out.slice(0, at) + out.slice(removeEnd);
    }
    return out;
  }
  // Closing paren of the anchor call, paren-matched on blanked code.
  let parenDepth = 0;
  let anchorEnd = -1;
  for (let i = stripped.indexOf("(", anchorStart); i < stripped.length; i += 1) {
    if (stripped[i] === "(") parenDepth += 1;
    else if (stripped[i] === ")" && (parenDepth -= 1) === 0) {
      anchorEnd = i + 1;
      break;
    }
  }
  if (anchorEnd < 0)
    throw new Error("with-madrasti-hardening: unbalanced super.onCreate call in MainActivity");
  const isKotlin = /override\s+fun\s+onCreate/.test(stripped);
  const statement = isKotlin ? FLAG_SECURE_SNIPPET : `${FLAG_SECURE_SNIPPET};`;
  const next = `${contents.slice(0, anchorEnd)}\n    ${statement}${contents.slice(anchorEnd)}`;
  // Structural verification of the result: never ship silently
  // without the real call inside onCreate.
  const verifyBody = stripCommentsAndStrings(next).slice(open, close + statement.length + 8);
  if (!FLAG_SECURE_CALL.test(verifyBody)) {
    throw new Error(
      "with-madrasti-hardening: FLAG_SECURE injection could not be verified in MainActivity",
    );
  }
  // A pre-existing clearFlags(FLAG_SECURE) later in onCreate would
  // undo the injection; the recursive pass removes every one.
  return applyMainActivity(next);
}

function withMadrastiHardening(config) {
  const {
    withAndroidManifest,
    withAppBuildGradle,
    withDangerousMod,
    withEntitlementsPlist,
    withGradleProperties,
    withInfoPlist,
    withPodfileProperties,
  } = require("@expo/config-plugins");
  config = withAndroidManifest(config, (mod) => {
    mod.modResults = applyAndroidManifest(mod.modResults);
    return mod;
  });

  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      await fs.promises.mkdir(xmlDir, { recursive: true });
      for (const [name, contents] of Object.entries(XML_RESOURCES)) {
        await fs.promises.writeFile(path.join(xmlDir, name), contents);
      }
      // FLAG_SECURE (Expo-10): patch the generated MainActivity.
      const javaRoot = path.join(mod.modRequest.platformProjectRoot, "app", "src", "main", "java");
      // Exactly one real (non-symlink) MainActivity may exist:
      // patching the first of several, or writing through a symlink,
      // could leave the shipped activity unflagged (pentest-5).
      const stack = [javaRoot];
      const candidates = [];
      while (stack.length > 0) {
        const dir = stack.pop();
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isSymbolicLink())
            throw new Error(`with-madrasti-hardening: symlink in generated java tree: ${full}`);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name === "MainActivity.kt" || entry.name === "MainActivity.java")
            candidates.push(full);
        }
      }
      if (candidates.length !== 1) {
        throw new Error(
          `with-madrasti-hardening: expected exactly one MainActivity, got ${candidates.length}; FLAG_SECURE not applied`,
        );
      }
      const before = await fs.promises.readFile(candidates[0], "utf8");
      const after = applyMainActivity(before);
      if (after !== before) await fs.promises.writeFile(candidates[0], after);
      return mod;
    },
  ]);

  config = withGradleProperties(config, (mod) => {
    mod.modResults = applyGradleProperties(mod.modResults);
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") {
      throw new Error("with-madrasti-hardening: expected a Groovy app/build.gradle");
    }
    mod.modResults.contents = applyAppBuildGradle(mod.modResults.contents);
    return mod;
  });

  // Task 12 (iOS): Hermes bytecode explicitly on.
  config = withPodfileProperties(config, (mod) => {
    mod.modResults["expo.jsEngine"] = "hermes";
    return mod;
  });

  // Task 13: App Transport Security with no arbitrary loads and no
  // local-networking exception in shipped builds.
  config = withInfoPlist(config, (mod) => {
    mod.modResults = applyInfoPlist(mod.modResults);
    return mod;
  });

  // Task 14: complete file protection. Trade-off, documented: while
  // the device is locked, background work cannot read app files until
  // the next unlock; foreground use is unaffected.
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults["com.apple.developer.default-data-protection"] = "NSFileProtectionComplete";
    return mod;
  });

  return config;
}

module.exports = withMadrastiHardening;
// Exported for unit tests only; the config-plugin loader uses the
// function above.
module.exports.__test = {
  XML_RESOURCES,
  applyAndroidManifest,
  applyGradleProperties,
  applyAppBuildGradle,
  applyMainActivity,
  FLAG_SECURE_SNIPPET,
  applyInfoPlist,
};
