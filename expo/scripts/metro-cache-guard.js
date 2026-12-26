// Metro cache confinement (wave333 supply-6; wave337 pentest-5
// حصر-Metro-بالروابط). METRO_CACHE_ROOT comes from the environment,
// so it must never aim creation or deletion at a sensitive tree
// through a symlink: every check below runs on realpath-resolved
// locations, the generation store must be a real directory whose
// realpath is a direct child of the resolved root, and the sweep
// only removes marker-stamped real directories that resolve inside
// the root. Pure Node fs/path so scripts/supply.test.mjs can prove
// the symlink cases without loading Metro.
const fs = require("fs");
const os = require("os");
const path = require("path");

const GENERATION_NAME = /^gen-[0-9a-f]{16}$/;
const MARKER_FILE = ".madrasti-metro-gen";

function isAtOrAncestor(candidate, target) {
  return candidate === target || target.startsWith(candidate + path.sep);
}

/**
 * Resolve and validate METRO_CACHE_ROOT. Creates the root if needed
 * (a cache root that does not exist yet is normal), then proves on
 * realpaths that it is not the filesystem root, the home directory,
 * the project, or an ancestor of the project. A symlinked root is
 * judged by where it points, never by its spelling.
 */
function resolveCacheRoot(root, projectDir) {
  if (!path.isAbsolute(root))
    throw new Error(`METRO_CACHE_ROOT must be an absolute path, got ${JSON.stringify(root)}`);
  // Judge the existing ancestor chain before creating anything:
  // mkdir-through-symlink would create directories at the target
  // before the realpath check below could refuse it.
  let ancestor = root;
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const realAncestor = fs.realpathSync(ancestor);
  const realProjectEarly = fs.realpathSync(projectDir);
  const ancestorBroad =
    realAncestor === path.parse(realAncestor).root ||
    realAncestor === fs.realpathSync(os.homedir()) ||
    isAtOrAncestor(realAncestor, realProjectEarly);
  // A plain (non-symlink) ancestor above the project is normal for
  // a sibling cache dir; only a symlink redirecting creation into
  // a broad tree, or the broad tree itself as root, is refused here.
  if (ancestorBroad && (realAncestor !== ancestor || ancestor === root))
    throw new Error(`METRO_CACHE_ROOT is too broad: ${JSON.stringify(root)}`);
  fs.mkdirSync(root, { recursive: true });
  const realRoot = fs.realpathSync(root);
  const realProject = fs.realpathSync(projectDir);
  const realHome = fs.realpathSync(os.homedir());
  if (
    realRoot === path.parse(realRoot).root ||
    realRoot === realHome ||
    isAtOrAncestor(realRoot, realProject)
  )
    throw new Error(`METRO_CACHE_ROOT is too broad: ${JSON.stringify(root)}`);
  return realRoot;
}

/**
 * Create (or reuse) the generation store under the resolved root.
 * A pre-existing entry that is a symlink or not a directory is
 * refused: mkdir-through-symlink would stamp and later sweep a
 * directory outside the root.
 */
function ensureGenerationStore(realRoot, generation) {
  if (!GENERATION_NAME.test(generation))
    throw new Error(`invalid metro cache generation: ${JSON.stringify(generation)}`);
  const store = path.join(realRoot, generation);
  let stat = null;
  try {
    stat = fs.lstatSync(store);
  } catch {}
  if (stat && (stat.isSymbolicLink() || !stat.isDirectory()))
    throw new Error(`metro cache generation is not a real directory: ${store}`);
  fs.mkdirSync(store, { recursive: true });
  if (fs.realpathSync(store) !== store)
    throw new Error(`metro cache generation resolves outside the cache root: ${store}`);
  const marker = path.join(store, MARKER_FILE);
  let markerStat = null;
  try {
    markerStat = fs.lstatSync(marker);
  } catch {}
  if (markerStat && markerStat.isSymbolicLink())
    throw new Error(`metro cache marker is a symlink: ${marker}`);
  fs.writeFileSync(marker, generation);
  return store;
}

/**
 * Remove stale generations: only real directories directly under
 * the resolved root, carrying our marker naming themselves, whose
 * realpath stays inside the root. Anything else is left alone.
 */
function sweepGenerations(realRoot, keepGeneration) {
  const removed = [];
  for (const entry of fs.readdirSync(realRoot, { withFileTypes: true })) {
    if (!GENERATION_NAME.test(entry.name) || entry.name === keepGeneration) continue;
    const candidate = path.join(realRoot, entry.name);
    try {
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
      if (fs.realpathSync(candidate) !== candidate) continue;
      const marker = path.join(candidate, MARKER_FILE);
      if (fs.lstatSync(marker).isSymbolicLink()) continue;
      if (fs.readFileSync(marker, "utf8").trim() !== entry.name) continue;
    } catch {
      continue;
    }
    fs.rmSync(candidate, { recursive: true, force: true });
    removed.push(entry.name);
  }
  return removed;
}

/**
 * Read the generation marker the platform clear rotates. A
 * symlinked marker file is refused (its target could name a
 * generation outside our control); an absent/invalid one yields "".
 */
function readGenerationMarker(markerPath) {
  try {
    if (fs.lstatSync(markerPath).isSymbolicLink()) return "";
    const value = fs.readFileSync(markerPath, "utf8").trim();
    return GENERATION_NAME.test(value) ? value : "";
  } catch {
    return "";
  }
}

module.exports = {
  GENERATION_NAME,
  MARKER_FILE,
  resolveCacheRoot,
  ensureGenerationStore,
  sweepGenerations,
  readGenerationMarker,
};
