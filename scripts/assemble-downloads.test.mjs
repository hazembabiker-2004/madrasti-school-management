import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { assembleDownloads } from "./assemble-downloads.mjs";

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function fixture(apkBytes) {
  const root = mkdtempSync(join(tmpdir(), "madrasti-assemble-"));
  const b64 = gzipSync(apkBytes, { level: 9 }).toString("base64");
  const half = Math.ceil(b64.length / 2);
  const texts = [b64.slice(0, half), b64.slice(half)];
  mkdirSync(join(root, "downloads-src", "lite"), { recursive: true });
  const parts = texts.map((text, index) => {
    const name = `part-${String(index).padStart(3, "0")}.b64`;
    writeFileSync(join(root, "downloads-src", "lite", name), `${text}\n`);
    return { path: `lite/${name}`, chars: text.length, sha256: sha256(Buffer.from(text)) };
  });
  const manifest = {
    version: 1,
    encoding: "gzip+base64",
    downloads: [
      {
        variant: "lite",
        file: "madrasti-lite-1.0.0.apk",
        sizeBytes: apkBytes.length,
        sha256: sha256(apkBytes),
        gzipBytes: gzipSync(apkBytes, { level: 9 }).length,
        parts,
      },
    ],
  };
  writeFileSync(
    join(root, "downloads-src", "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return { root, manifest };
}

test("assembles parts into the exact fingerprinted APK", () => {
  const apk = Buffer.from("PK\x03\x04 fake but fingerprinted ".repeat(64));
  const { root } = fixture(apk);
  const [result] = assembleDownloads(root);
  assert.equal(result.sha256, sha256(apk));
  assert.deepEqual(readFileSync(join(root, "public", "downloads", "madrasti-lite-1.0.0.apk")), apk);
});

test("fails closed when a part is corrupted", () => {
  const apk = Buffer.from("PK\x03\x04 fake but fingerprinted ".repeat(64));
  const { root } = fixture(apk);
  const partPath = join(root, "downloads-src", "lite", "part-000.b64");
  const text = readFileSync(partPath, "utf8").trim();
  writeFileSync(partPath, `${text[0] === "A" ? "B" : "A"}${text.slice(1)}\n`);
  assert.throws(() => assembleDownloads(root), /fingerprint mismatch/);
});

test("fails closed when the manifest fingerprint does not match", () => {
  const apk = Buffer.from("PK\x03\x04 fake but fingerprinted ".repeat(64));
  const { root, manifest } = fixture(apk);
  manifest.downloads[0].sha256 = "0".repeat(64);
  writeFileSync(
    join(root, "downloads-src", "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  assert.throws(() => assembleDownloads(root), /does not match manifest/);
});
