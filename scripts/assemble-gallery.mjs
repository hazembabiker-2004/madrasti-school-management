// Assemble the README gallery images into public/gallery/ at
// build/run time, so the live site serves them and the README can
// reference them by absolute URL.
//
// Why text parts: the WebP binaries cannot be pushed as binaries
// through the available GitHub channel (UTF-8 text snapshots via
// push_files; a binary test upload was verified corrupted and
// removed), the same constraint that put the fonts in fonts-src/
// and the APKs in downloads-src/. Each image is therefore stored in
// the repository as one gzip+base64 text part under gallery-src/,
// with a manifest pinning every part's SHA-256 plus the assembled
// file's size and SHA-256. docs/assets/MANIFEST.md describes the
// gallery honestly (live screenshots vs design references).
//
// This script runs before the web build/dev/quality chain (see
// package.json; `bun run assemble:gallery` manually). It fails
// closed: a missing part, a part fingerprint mismatch, a size
// mismatch, or a final fingerprint mismatch exits non-zero and no
// file is written for that image, so a corrupted image can never
// ship silently. Generated binaries are gitignored.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const SHA256_HEX = /^[0-9a-f]{64}$/;
// Only the generated gallery location may ever be written.
const TARGET = /^public\/gallery\/[a-z0-9][a-z0-9-]*\.webp$/;
const PART_PATH = /^[a-z0-9][a-z0-9-]*\.webp\.b64$/;

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fail(message) {
  throw new Error(`assemble-gallery: ${message}`);
}

function readManifest(rootDir) {
  const manifestPath = join(rootDir, "gallery-src", "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail(`cannot read ${manifestPath}: ${error.message}`);
  }
  if (manifest.encoding !== "gzip+base64" || !Array.isArray(manifest.images)) {
    fail("manifest must declare encoding gzip+base64 and an images array");
  }
  if (manifest.images.length === 0) fail("manifest lists no images");
  return manifest;
}

function assembleOne(rootDir, entry, seen) {
  if (!TARGET.test(entry.target ?? "")) {
    fail(`unsafe or missing target ${entry.target}`);
  }
  if (seen.has(entry.target)) fail(`duplicate target ${entry.target}`);
  seen.add(entry.target);
  if (!SHA256_HEX.test(entry.sha256 ?? "")) {
    fail(`manifest sha256 for ${entry.target} is not 64 hex digits`);
  }
  if (!Array.isArray(entry.parts) || entry.parts.length === 0) {
    fail(`manifest lists no parts for ${entry.target}`);
  }
  const chunks = entry.parts.map((part) => {
    if (!PART_PATH.test(part.path ?? "")) {
      fail(`unsafe part path ${part.path} for ${entry.target}`);
    }
    const text = readFileSync(join(rootDir, "gallery-src", part.path), "utf8").trim();
    if (text.length !== part.chars) {
      fail(`part ${part.path} has ${text.length} chars, manifest says ${part.chars}`);
    }
    if (sha256(Buffer.from(text)) !== part.sha256) {
      fail(`part ${part.path} fingerprint mismatch`);
    }
    return text;
  });
  const image = gunzipSync(Buffer.from(chunks.join(""), "base64"));
  if (image.length !== entry.sizeBytes) {
    fail(`${entry.target} assembled to ${image.length} bytes, manifest says ${entry.sizeBytes}`);
  }
  const digest = sha256(image);
  if (digest !== entry.sha256) {
    fail(`${entry.target} fingerprint ${digest} does not match manifest ${entry.sha256}`);
  }
  const outPath = join(rootDir, entry.target);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, image);
  renameSync(tmpPath, outPath);
  return { target: entry.target, sizeBytes: image.length, sha256: digest };
}

export function assembleGallery(rootDir) {
  const manifest = readManifest(rootDir);
  const seen = new Set();
  return manifest.images.map((entry) => assembleOne(rootDir, entry, seen));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    for (const result of assembleGallery(rootDir)) {
      console.log(
        `assemble-gallery: ${result.target} ${result.sizeBytes} bytes sha256 ${result.sha256}`,
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
