import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { assembleGallery } from "./assemble-gallery.mjs";

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// The README gallery contract: 16 design references, 8 live public
// screenshots, and the comparison board. The manifest must name
// exactly these targets, nothing more, nothing renamed.
const EXPECTED_TARGETS = [
  "public/gallery/comparison-public.webp",
  "public/gallery/design-404.webp",
  "public/gallery/design-about.webp",
  "public/gallery/design-attendance.webp",
  "public/gallery/design-developer.webp",
  "public/gallery/design-download.webp",
  "public/gallery/design-home.webp",
  "public/gallery/design-invoices.webp",
  "public/gallery/design-login.webp",
  "public/gallery/design-more.webp",
  "public/gallery/design-mosaic.webp",
  "public/gallery/design-notifications.webp",
  "public/gallery/design-privacy.webp",
  "public/gallery/design-results.webp",
  "public/gallery/design-schedule.webp",
  "public/gallery/design-search.webp",
  "public/gallery/design-set-password.webp",
  "public/gallery/live-404.webp",
  "public/gallery/live-about.webp",
  "public/gallery/live-developer.webp",
  "public/gallery/live-download.webp",
  "public/gallery/live-home.webp",
  "public/gallery/live-login.webp",
  "public/gallery/live-privacy.webp",
  "public/gallery/live-set-password.webp",
];

function fixture(entries) {
  const root = mkdtempSync(join(tmpdir(), "madrasti-gallery-"));
  mkdirSync(join(root, "gallery-src"), { recursive: true });
  const images = entries.map(({ target, bytes }) => {
    const name = `${target.split("/").at(-1)}.b64`;
    const text = gzipSync(bytes, { level: 9 }).toString("base64");
    writeFileSync(join(root, "gallery-src", name), `${text}\n`);
    return {
      target,
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      parts: [{ path: name, chars: text.length, sha256: sha256(Buffer.from(text)) }],
    };
  });
  const manifest = { version: 1, encoding: "gzip+base64", images };
  writeFileSync(
    join(root, "gallery-src", "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return { root, manifest };
}

test("assembles text parts into the exact fingerprinted images", () => {
  const webp = Buffer.from("RIFF fake but fingerprinted ".repeat(64));
  const { root } = fixture([{ target: "public/gallery/live-404.webp", bytes: webp }]);
  const results = assembleGallery(root);
  assert.deepEqual(
    results.map((r) => r.sha256),
    [sha256(webp)],
  );
  assert.deepEqual(readFileSync(join(root, "public/gallery/live-404.webp")), webp);
});

test("fails closed on a corrupted part and writes nothing", () => {
  const webp = Buffer.from("RIFF fake ".repeat(64));
  const { root } = fixture([{ target: "public/gallery/live-404.webp", bytes: webp }]);
  const partPath = join(root, "gallery-src", "live-404.webp.b64");
  const text = readFileSync(partPath, "utf8").trim();
  writeFileSync(partPath, `${text.slice(0, -4)}AAAA\n`);
  assert.throws(() => assembleGallery(root), /fingerprint mismatch/);
  assert.equal(existsSync(join(root, "public/gallery/live-404.webp")), false);
});

test("refuses targets outside public/gallery", () => {
  const { root } = fixture([{ target: "public/gallery/live-404.webp", bytes: Buffer.from("x") }]);
  const manifestPath = join(root, "gallery-src", "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.images[0].target = "public/downloads/evil.webp";
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  assert.throws(() => assembleGallery(root), /unsafe or missing target/);
});

test("repository manifest names exactly the gallery contract", () => {
  const manifest = JSON.parse(readFileSync(join(repoRoot, "gallery-src", "manifest.json"), "utf8"));
  assert.equal(manifest.encoding, "gzip+base64");
  assert.deepEqual(manifest.images.map((entry) => entry.target).sort(), EXPECTED_TARGETS);
  const results = assembleGallery(repoRoot);
  assert.equal(results.length, EXPECTED_TARGETS.length);
});
