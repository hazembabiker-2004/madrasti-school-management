// Assemble the published Android APKs into public/downloads/ at build time.
//
// Why chunks: the release-signed APKs (55.0 / 42.1 MiB) cannot be pushed as
// binaries through the available GitHub channel (UTF-8 text snapshots of at
// most 16 MiB; browser upload caps at 25 MiB; the repository is private, so
// Release asset URLs are not public). Each APK is therefore stored in the
// repository as gzip+base64 text parts under downloads-src/<variant>/, each
// part below the snapshot bound, with a manifest pinning every part's
// SHA-256 plus the assembled file's size and SHA-256 (the same fingerprint
// published on the download page via src/lib/downloads.ts).
//
// This script runs before `vite build` (see the build script in
// package.json), so Vercel serves the exact measured files. It fails closed:
// a missing part, a part fingerprint mismatch, a size mismatch, or a final
// fingerprint mismatch exits non-zero and no file is written, so a broken
// download button can never ship silently.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const SHA256_HEX = /^[0-9a-f]{64}$/;

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fail(message) {
  throw new Error(`assemble-downloads: ${message}`);
}

function readManifest(rootDir) {
  const manifestPath = join(rootDir, "downloads-src", "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail(`cannot read ${manifestPath}: ${error.message}`);
  }
  if (manifest.encoding !== "gzip+base64" || !Array.isArray(manifest.downloads)) {
    fail("manifest must declare encoding gzip+base64 and a downloads array");
  }
  if (manifest.downloads.length === 0) fail("manifest lists no downloads");
  return manifest;
}

function assembleOne(rootDir, entry) {
  if (!/^[a-z0-9][a-z0-9.-]*\.apk$/.test(entry.file ?? "")) {
    fail(`unsafe or missing file name for variant ${entry.variant}`);
  }
  if (!SHA256_HEX.test(entry.sha256 ?? "")) {
    fail(`manifest sha256 for ${entry.file} is not 64 hex digits`);
  }
  if (!Array.isArray(entry.parts) || entry.parts.length === 0) {
    fail(`manifest lists no parts for ${entry.file}`);
  }
  const chunks = entry.parts.map((part) => {
    if (!/^[a-z]+\/part-\d{3}\.b64$/.test(part.path ?? "")) {
      fail(`unsafe part path ${part.path} for ${entry.file}`);
    }
    const text = readFileSync(join(rootDir, "downloads-src", part.path), "utf8").trim();
    if (text.length !== part.chars) {
      fail(`part ${part.path} has ${text.length} chars, manifest says ${part.chars}`);
    }
    if (sha256(Buffer.from(text)) !== part.sha256) {
      fail(`part ${part.path} fingerprint mismatch`);
    }
    return text;
  });
  const apk = gunzipSync(Buffer.from(chunks.join(""), "base64"));
  if (apk.length !== entry.sizeBytes) {
    fail(`${entry.file} assembled to ${apk.length} bytes, manifest says ${entry.sizeBytes}`);
  }
  const digest = sha256(apk);
  if (digest !== entry.sha256) {
    fail(`${entry.file} fingerprint ${digest} does not match manifest ${entry.sha256}`);
  }
  const outPath = join(rootDir, "public", "downloads", entry.file);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, apk);
  renameSync(tmpPath, outPath);
  return { file: entry.file, sizeBytes: apk.length, sha256: digest };
}

export function assembleDownloads(rootDir) {
  const manifest = readManifest(rootDir);
  return manifest.downloads.map((entry) => assembleOne(rootDir, entry));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    for (const result of assembleDownloads(rootDir)) {
      console.log(
        `assemble-downloads: public/downloads/${result.file} ` +
          `${result.sizeBytes} bytes sha256 ${result.sha256}`,
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
