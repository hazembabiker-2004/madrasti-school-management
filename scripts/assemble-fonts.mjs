// Assemble the self-hosted Arabic fonts into public/fonts/ (web woff2)
// and expo/assets/fonts/ (Expo TTF) at build/run time.
//
// Why text parts: the subset font binaries (5 woff2 + 5 TTF, SPEC §3)
// cannot be pushed as binaries through the available GitHub channel
// (UTF-8 text snapshots via push_files), the same constraint that put
// the APKs in downloads-src/. Each font is therefore stored in the
// repository as one gzip+base64 text part under fonts-src/<web|expo>/,
// with a manifest pinning every part's SHA-256 plus the assembled
// file's size and SHA-256. The OFL licence texts stay committed as
// plain text beside the generated binaries.
//
// This script runs before the web build/dev/test chain and before
// every Expo start/build/test/EAS hook (see the scripts in both
// package.json files; `bun run assemble:fonts` at the root, or
// `bun run fonts` inside expo/, before a raw `expo prebuild`). It
// fails closed: a missing part, a part fingerprint mismatch, a size
// mismatch, or a final fingerprint mismatch exits non-zero and no
// file is written for that font, so a corrupted font can never ship
// or bundle silently. Generated binaries are gitignored.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const SHA256_HEX = /^[0-9a-f]{64}$/;
// Only the two generated font locations may ever be written.
const TARGET =
  /^(?:public\/fonts\/[a-z0-9][a-z0-9-]*\.woff2|expo\/assets\/fonts\/[A-Za-z0-9][A-Za-z0-9-]*\.ttf)$/;
const PART_PATH = /^(?:web|expo)\/[A-Za-z0-9][A-Za-z0-9.-]*\.(?:woff2|ttf)\.b64$/;

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fail(message) {
  throw new Error(`assemble-fonts: ${message}`);
}

function readManifest(rootDir) {
  const manifestPath = join(rootDir, "fonts-src", "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail(`cannot read ${manifestPath}: ${error.message}`);
  }
  if (manifest.encoding !== "gzip+base64" || !Array.isArray(manifest.fonts)) {
    fail("manifest must declare encoding gzip+base64 and a fonts array");
  }
  if (manifest.fonts.length === 0) fail("manifest lists no fonts");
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
    const text = readFileSync(join(rootDir, "fonts-src", part.path), "utf8").trim();
    if (text.length !== part.chars) {
      fail(`part ${part.path} has ${text.length} chars, manifest says ${part.chars}`);
    }
    if (sha256(Buffer.from(text)) !== part.sha256) {
      fail(`part ${part.path} fingerprint mismatch`);
    }
    return text;
  });
  const font = gunzipSync(Buffer.from(chunks.join(""), "base64"));
  if (font.length !== entry.sizeBytes) {
    fail(`${entry.target} assembled to ${font.length} bytes, manifest says ${entry.sizeBytes}`);
  }
  const digest = sha256(font);
  if (digest !== entry.sha256) {
    fail(`${entry.target} fingerprint ${digest} does not match manifest ${entry.sha256}`);
  }
  const outPath = join(rootDir, entry.target);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, font);
  renameSync(tmpPath, outPath);
  return { target: entry.target, sizeBytes: font.length, sha256: digest };
}

export function assembleFonts(rootDir) {
  const manifest = readManifest(rootDir);
  const seen = new Set();
  return manifest.fonts.map((entry) => assembleOne(rootDir, entry, seen));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    for (const result of assembleFonts(rootDir)) {
      console.log(
        `assemble-fonts: ${result.target} ${result.sizeBytes} bytes sha256 ${result.sha256}`,
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
