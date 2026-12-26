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
  const application = manifest.manifest?.application?.[0];
  if (!application)
    throw new Error("with-madrasti-hardening: no main application in AndroidManifest");
  application.$ = application.$ ?? {};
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
const GRADLE_PROPERTIES = {
  hermesEnabled: "true",
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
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
  // Brace-matched parse (wave333 supply-9): a regex over the whole file
  // is bypassed by "debuggable false" in a comment, the debug block, or
  // a flavor, and never removes a later "debuggable true" in release.
  // Strip line/block comments for structure detection, locate
  // buildTypes { ... release { ... } }, delete every debuggable line
  // inside release, then insert exactly one "debuggable false".
  const stripped = contents
    .replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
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
  const buildTypes = block(stripped, "buildTypes");
  if (!buildTypes)
    throw new Error("with-madrasti-hardening: no buildTypes block in app/build.gradle");
  const release = block(stripped.slice(0, buildTypes.close), "release", buildTypes.open);
  if (!release)
    throw new Error("with-madrasti-hardening: no release build type in app/build.gradle");
  const inner = contents
    .slice(release.open + 1, release.close)
    .replace(/^[ \t]*debuggable\s+(?:true|false)\b[^\n]*\n?/gm, "")
    .replace(/^\n+/, "");
  return (
    contents.slice(0, release.open + 1) +
    "\n            debuggable false\n" +
    inner +
    contents.slice(release.close)
  );
}

function applyInfoPlist(plist) {
  return {
    ...plist,
    NSAppTransportSecurity: {
      ...(plist.NSAppTransportSecurity ?? {}),
      NSAllowsArbitraryLoads: false,
      NSAllowsArbitraryLoadsInWebContent: false,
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

function applyMainActivity(contents) {
  if (contents.includes("FLAG_SECURE")) return contents;
  const anchor = contents.match(/super\.onCreate\([^)]*\)/);
  if (!anchor) {
    throw new Error(
      "with-madrasti-hardening: no super.onCreate anchor in MainActivity; FLAG_SECURE not applied",
    );
  }
  const isKotlin = /override\s+fun\s+onCreate/.test(contents);
  const statement = isKotlin ? FLAG_SECURE_SNIPPET : `${FLAG_SECURE_SNIPPET};`;
  return contents.replace(anchor[0], `${anchor[0]}\n    ${statement}`);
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
      const stack = [javaRoot];
      let patched = false;
      while (stack.length > 0 && !patched) {
        const dir = stack.pop();
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name === "MainActivity.kt" || entry.name === "MainActivity.java") {
            const before = await fs.promises.readFile(full, "utf8");
            const after = applyMainActivity(before);
            if (after !== before) await fs.promises.writeFile(full, after);
            patched = true;
          }
        }
      }
      if (!patched) {
        throw new Error("with-madrasti-hardening: MainActivity not found; FLAG_SECURE not applied");
      }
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
