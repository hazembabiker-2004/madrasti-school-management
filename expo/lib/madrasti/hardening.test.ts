// Native-hardening config plugin (wave319 tasks 7-14): the pure
// transforms are tested here; the generated native projects are
// verified by an actual `expo prebuild` run (task 19).

import { describe, expect, test } from "bun:test";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require("../../plugins/with-madrasti-hardening.js");
const { XML_RESOURCES, applyAndroidManifest, applyGradleProperties, applyAppBuildGradle } =
  plugin.__test;

describe("network security config (tasks 8, 9)", () => {
  const xml = XML_RESOURCES["network_security_config.xml"];

  test("cleartext is refused and only system CAs are trusted", () => {
    expect(xml).toContain('cleartextTrafficPermitted="false"');
    expect(xml).toContain('<certificates src="system" />');
    expect(xml).not.toContain('src="user"');
    expect(xml).not.toContain("debug-overrides");
  });
});

describe("backup exclusion (task 7)", () => {
  test("legacy backup rules exclude every domain", () => {
    const xml = XML_RESOURCES["backup_rules.xml"];
    for (const domain of ["root", "file", "database", "sharedpref", "external"]) {
      expect(xml).toContain(`<exclude domain="${domain}" path="." />`);
    }
  });

  test("data extraction rules exclude cloud backup and transfer", () => {
    const xml = XML_RESOURCES["data_extraction_rules.xml"];
    expect(xml).toContain("<cloud-backup>");
    expect(xml).toContain("<device-transfer>");
    expect(xml.match(/<exclude /g)).toHaveLength(10);
  });
});

describe("android manifest attributes (tasks 7, 8)", () => {
  test("backup and cleartext are off and XML resources are wired", () => {
    const manifest = {
      manifest: {
        application: [{ $: { "android:name": ".MainApplication" } }],
      },
    };
    const result = applyAndroidManifest(manifest);
    const attrs = result.manifest.application[0].$;
    expect(attrs["android:allowBackup"]).toBe("false");
    expect(attrs["android:fullBackupContent"]).toBe("@xml/backup_rules");
    expect(attrs["android:dataExtractionRules"]).toBe("@xml/data_extraction_rules");
    expect(attrs["android:usesCleartextTraffic"]).toBe("false");
    expect(attrs["android:networkSecurityConfig"]).toBe("@xml/network_security_config");
  });
});

describe("gradle properties (tasks 11, 12)", () => {
  test("R8, resource shrinking, and Hermes are on; stale values replaced", () => {
    const items = [
      { type: "comment", value: "# keep me" },
      { type: "property", key: "hermesEnabled", value: "false" },
      { type: "property", key: "other", value: "1" },
    ];
    const result = applyGradleProperties(items);
    const props = Object.fromEntries(
      result
        .filter((item: { type: string }) => item.type === "property")
        .map((item: { key: string; value: string }) => [item.key, item.value]),
    );
    expect(props.hermesEnabled).toBe("true");
    expect(props["android.enableMinifyInReleaseBuilds"]).toBe("true");
    expect(props["android.enableShrinkResourcesInReleaseBuilds"]).toBe("true");
    expect(props.other).toBe("1");
    expect(result.some((item: { type: string }) => item.type === "comment")).toBe(true);
    expect(result.filter((item: { key?: string }) => item.key === "hermesEnabled")).toHaveLength(1);
  });
});

describe("release debuggable (task 10)", () => {
  const gradle = `android {
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.release
        }
    }
}`;

  test("debuggable false lands in release only", () => {
    const result = applyAppBuildGradle(gradle);
    const releaseAt = result.indexOf("release {");
    const debuggableAt = result.indexOf("debuggable false");
    expect(debuggableAt).toBeGreaterThan(releaseAt);
    expect(result.match(/debuggable false/g)).toHaveLength(1);
  });

  test("already-hardened gradle is left untouched", () => {
    const once = applyAppBuildGradle(gradle);
    expect(applyAppBuildGradle(once)).toBe(once);
  });

  test("missing buildTypes fails loudly instead of silently skipping", () => {
    expect(() => applyAppBuildGradle("android {}")).toThrow("buildTypes");
  });
});
