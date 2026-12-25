// Local Expo config plugin: pin Android transport/backup posture in
// the generated manifest. app.json has no usesCleartextTraffic field,
// so without this the value would be whatever defaults/merges produce.
// - usesCleartextTraffic=false: no http:// traffic, ever (all
//   backends are https; see lib/api-url.ts allowlist).
// - allowBackup=false: school data, queued writes and preferences
//   must not ride Android Auto Backup / device-transfer extraction.
//   (Also set via android.allowBackup in app.json; pinned here too so
//   a manifest merge cannot silently re-enable it.)
const { withAndroidManifest } = require("@expo/config-plugins");

function applyAndroidSecurity(androidManifest) {
  const application = androidManifest.manifest.application?.[0];
  if (!application) return androidManifest;
  application.$ = application.$ ?? {};
  application.$["android:usesCleartextTraffic"] = "false";
  application.$["android:allowBackup"] = "false";
  return androidManifest;
}

function withAndroidSecurity(config) {
  return withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = applyAndroidSecurity(modConfig.modResults);
    return modConfig;
  });
}

module.exports = withAndroidSecurity;
module.exports.applyAndroidSecurity = applyAndroidSecurity;
