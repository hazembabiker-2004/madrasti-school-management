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
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withEntitlementsPlist,
  withGradleProperties,
  withInfoPlist,
  withPodfileProperties,
} = require("@expo/config-plugins");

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
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  application.$["android:allowBackup"] = "false";
  application.$["android:fullBackupContent"] = "@xml/backup_rules";
  application.$["android:dataExtractionRules"] = "@xml/data_extraction_rules";
  application.$["android:usesCleartextTraffic"] = "false";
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
  if (/debuggable\s+false/.test(contents)) {
    return contents;
  }
  const buildTypesAt = contents.indexOf("buildTypes");
  if (buildTypesAt === -1) {
    throw new Error("with-madrasti-hardening: no buildTypes block in app/build.gradle");
  }
  const head = contents.slice(0, buildTypesAt);
  const tail = contents.slice(buildTypesAt);
  if (!/\brelease\s*\{/.test(tail)) {
    throw new Error("with-madrasti-hardening: no release build type in app/build.gradle");
  }
  return head + tail.replace(/\brelease\s*\{/, (match) => `${match}\n            debuggable false`);
}

function withMadrastiHardening(config) {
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

  // Task 13: App Transport Security with no arbitrary loads. Local
  // networking is left as the template sets it so development builds
  // can still reach Metro on the LAN; that exception does not apply
  // to arbitrary internet hosts.
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSAppTransportSecurity = {
      ...(mod.modResults.NSAppTransportSecurity ?? {}),
      NSAllowsArbitraryLoads: false,
      NSAllowsArbitraryLoadsInWebContent: false,
    };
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
};
