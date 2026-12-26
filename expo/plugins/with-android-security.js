// Local Expo config plugin: pin Android transport/backup posture in
// the generated manifest. app.json has no usesCleartextTraffic field,
// so without this the value would be whatever defaults/merges produce.
// - usesCleartextTraffic=false: no http:// traffic, ever (all
//   backends are https; see lib/api-url.ts allowlist).
// - allowBackup=false: school data, queued writes and preferences
//   must not ride Android Auto Backup / device-transfer extraction.
//   (Also set via android.allowBackup in app.json; pinned here too so
//   a manifest merge cannot silently re-enable it.)
// Required lazily so the pure transform stays unit-testable without
// the Expo plugin runtime installed (same pattern as the hardening
// plugin).

function applyAndroidSecurity(androidManifest) {
  const applications = androidManifest.manifest.application ?? [];
  // Fail closed (pentest-5): a missing or duplicated application
  // element must fail the build, not silently ship the template's
  // cleartext/backup defaults.
  if (applications.length !== 1)
    throw new Error(
      `with-android-security: expected exactly one application element, got ${applications.length}`,
    );
  const application = applications[0];
  application.$ = application.$ ?? {};
  application.$["android:usesCleartextTraffic"] = "false";
  application.$["android:allowBackup"] = "false";
  return androidManifest;
}

function withAndroidSecurity(config) {
  const { withAndroidManifest } = require("@expo/config-plugins");
  return withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = applyAndroidSecurity(modConfig.modResults);
    return modConfig;
  });
}

module.exports = withAndroidSecurity;
module.exports.applyAndroidSecurity = applyAndroidSecurity;
