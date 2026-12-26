const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// 3D: self-contained binary glTF models and HDR environment maps ship as assets.
config.resolver.assetExts.push("glb", "hdr");

// three.js runs on WebGPU (components/three, added by the expo-3d skill's install script): every bare `three` import, addons included, gets the WebGPU build.
// Resolved per import, not when Metro starts: an app can lack three, and Metro keeps running when three is installed.
const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) =>
  (resolveRequest ?? context.resolveRequest)(
    context,
    moduleName === "three" ? "three/webgpu" : moduleName,
    platform,
  );

// A sandbox/CI may set METRO_CACHE_ROOT to a disk that survives restarts;
// unset (e.g. an exported project), Metro keeps its default tmpdir cache.
if (process.env.METRO_CACHE_ROOT) {
  const crypto = require("crypto");
  const fs = require("fs");
  const path = require("path");
  const { FileStore } = require("metro-cache");
  // Confinement lives in scripts/metro-cache-guard.js (pentest-5):
  // realpath-based, so a symlinked root or generation directory
  // cannot aim creation/deletion outside the cache root, and the
  // sweep only removes marker-stamped real directories inside it.
  const guard = require("./scripts/metro-cache-guard");
  const marker = path.join(__dirname, "node_modules", ".cache", "metro", ".metro-cache-root");
  try {
    const realRoot = guard.resolveCacheRoot(process.env.METRO_CACHE_ROOT, __dirname);
    let generation = guard.readGenerationMarker(marker);
    if (!generation) {
      generation = `gen-${crypto.randomBytes(8).toString("hex")}`;
      // Refuse symlinked marker ancestors: writing through one
      // would stamp a file outside the project tree.
      for (const part of ["node_modules", ".cache", "metro"]) {
        const candidate = path.join(
          __dirname,
          ...["node_modules", ".cache", "metro"].slice(
            0,
            ["node_modules", ".cache", "metro"].indexOf(part) + 1,
          ),
        );
        try {
          if (fs.lstatSync(candidate).isSymbolicLink())
            throw new Error(`metro marker ancestor is a symlink: ${candidate}`);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, generation);
    }
    const store = guard.ensureGenerationStore(realRoot, generation);
    guard.sweepGenerations(realRoot, generation);
    config.cacheStores = [new FileStore({ root: store })];
  } catch (error) {
    // Fall back to Metro's default store, which the platform's clears handle.
    console.warn(`metro.config.js: persisted cache disabled: ${error.message}`);
  }
}

// inlineRem 16 keeps Tailwind on the 4 pt grid on device (NativeWind defaults to 14, so p-4 would be 14 pt) and matches web.
module.exports = withNativeWind(config, { input: "./global.css", inlineRem: 16 });
