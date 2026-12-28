import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { assembleFonts } from "./assemble-fonts.mjs";

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// The ten SPEC §3 subset fonts: Plex 400/500/600 + Kufi 700/800, as
// web woff2 and Expo TTF. This list is the contract; the manifest must
// name exactly these targets, nothing more, nothing renamed.
const EXPECTED_TARGETS = [
  "public/fonts/ibm-plex-sans-arabic-400.woff2",
  "public/fonts/ibm-plex-sans-arabic-500.woff2",
  "public/fonts/ibm-plex-sans-arabic-600.woff2",
  "public/fonts/noto-kufi-arabic-700.woff2",
  "public/fonts/noto-kufi-arabic-800.woff2",
  "expo/assets/fonts/IBMPlexSansArabic-Regular.ttf",
  "expo/assets/fonts/IBMPlexSansArabic-Medium.ttf",
  "expo/assets/fonts/IBMPlexSansArabic-SemiBold.ttf",
  "expo/assets/fonts/NotoKufiArabic-Bold.ttf",
  "expo/assets/fonts/NotoKufiArabic-ExtraBold.ttf",
];

function fixture(entries) {
  const root = mkdtempSync(join(tmpdir(), "madrasti-fonts-"));
  const fonts = entries.map(({ target, bytes }) => {
    const group = target.startsWith("public/") ? "web" : "expo";
    const name = `${target.split("/").at(-1)}.b64`;
    const text = gzipSync(bytes, { level: 9 }).toString("base64");
    mkdirSync(join(root, "fonts-src", group), { recursive: true });
    writeFileSync(join(root, "fonts-src", group, name), `${text}\n`);
    return {
      target,
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      gzipBytes: gzipSync(bytes, { level: 9 }).length,
      parts: [{ path: `${group}/${name}`, chars: text.length, sha256: sha256(Buffer.from(text)) }],
    };
  });
  const manifest = { version: 1, encoding: "gzip+base64", fonts };
  writeFileSync(join(root, "fonts-src", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { root, manifest };
}

test("assembles web and expo parts into the exact fingerprinted fonts", () => {
  const woff2 = Buffer.from("wOF2 fake but fingerprinted ".repeat(64));
  const ttf = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.from("fake ttf ".repeat(64))]);
  const { root } = fixture([
    { target: "public/fonts/ibm-plex-sans-arabic-400.woff2", bytes: woff2 },
    { target: "expo/assets/fonts/NotoKufiArabic-Bold.ttf", bytes: ttf },
  ]);
  const results = assembleFonts(root);
  assert.deepEqual(
    results.map((r) => r.sha256),
    [sha256(woff2), sha256(ttf)],
  );
  assert.deepEqual(
    readFileSync(join(root, "public", "fonts", "ibm-plex-sans-arabic-400.woff2")),
    woff2,
  );
  assert.deepEqual(
    readFileSync(join(root, "expo", "assets", "fonts", "NotoKufiArabic-Bold.ttf")),
    ttf,
  );
});

test("fails closed when a part is corrupted", () => {
  const { root } = fixture([
    { target: "public/fonts/noto-kufi-arabic-800.woff2", bytes: Buffer.from("wOF2 ".repeat(64)) },
  ]);
  const partPath = join(root, "fonts-src", "web", "noto-kufi-arabic-800.woff2.b64");
  const text = readFileSync(partPath, "utf8").trim();
  writeFileSync(partPath, `${text[0] === "A" ? "B" : "A"}${text.slice(1)}\n`);
  assert.throws(() => assembleFonts(root), /fingerprint mismatch/);
  assert.equal(existsSync(join(root, "public", "fonts", "noto-kufi-arabic-800.woff2")), false);
});

test("fails closed when the manifest fingerprint does not match", () => {
  const { root, manifest } = fixture([
    {
      target: "expo/assets/fonts/IBMPlexSansArabic-Regular.ttf",
      bytes: Buffer.from("ttf ".repeat(64)),
    },
  ]);
  manifest.fonts[0].sha256 = "0".repeat(64);
  writeFileSync(join(root, "fonts-src", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  assert.throws(() => assembleFonts(root), /does not match manifest/);
});

test("fails closed on a target outside the two generated font locations", () => {
  const { root, manifest } = fixture([
    {
      target: "public/fonts/ibm-plex-sans-arabic-400.woff2",
      bytes: Buffer.from("wOF2 ".repeat(64)),
    },
  ]);
  manifest.fonts[0].target = "src/evil.woff2";
  writeFileSync(join(root, "fonts-src", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  assert.throws(() => assembleFonts(root), /unsafe or missing target/);
});

test("committed fonts-src manifest pins the ten SPEC fonts by fingerprint", () => {
  const manifest = JSON.parse(readFileSync(join(repoRoot, "fonts-src", "manifest.json"), "utf8"));
  assert.equal(manifest.encoding, "gzip+base64");
  assert.deepEqual(
    manifest.fonts.map((font) => font.target),
    EXPECTED_TARGETS,
  );
  for (const font of manifest.fonts) {
    assert.equal(font.parts.length, 1, font.target);
    const [part] = font.parts;
    const text = readFileSync(join(repoRoot, "fonts-src", part.path), "utf8").trim();
    assert.equal(text.length, part.chars, part.path);
    assert.equal(sha256(Buffer.from(text)), part.sha256, part.path);
    const bytes = gunzipSync(Buffer.from(text, "base64"));
    assert.equal(bytes.length, font.sizeBytes, font.target);
    assert.equal(sha256(bytes), font.sha256, font.target);
    if (font.target.endsWith(".woff2")) {
      assert.equal(bytes.subarray(0, 4).toString("latin1"), "wOF2", font.target);
    } else {
      assert.deepEqual([...bytes.subarray(0, 4)], [0, 1, 0, 0], font.target);
    }
  }
  // OFL licences stay committed plain text beside the generated files.
  for (const dir of ["public/fonts", "expo/assets/fonts"]) {
    for (const licence of ["OFL-NotoKufiArabic.txt", "OFL-IBMPlexSansArabic.txt"]) {
      assert.match(
        readFileSync(join(repoRoot, dir, licence), "utf8"),
        /SIL Open Font License, Version 1\.1/,
      );
    }
  }
});

test("assemble is wired into web, expo, quality, and the ignore files", () => {
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  for (const script of ["dev", "build", "build:dev", "test", "quality"]) {
    assert.match(rootPkg.scripts[script], /scripts\/assemble-fonts\.mjs/, script);
  }
  assert.equal(rootPkg.scripts["assemble:fonts"], "node scripts/assemble-fonts.mjs");
  // PR #128: the pushed build script lacked assemble-fonts and Vercel
  // shipped /fonts/*.woff2 as 404s behind a READY deployment. The Vite
  // config itself must assemble at load time so no host build command
  // or preset can skip the step again.
  const viteConfig = readFileSync(join(repoRoot, "vite.config.ts"), "utf8");
  assert.match(viteConfig, /import \{ assembleFonts \} from "\.\/scripts\/assemble-fonts\.mjs"/);
  assert.match(viteConfig, /if \(!contractCli\) assembleFonts\(/);
  assert.match(rootPkg.scripts["test:scripts"], /scripts\/assemble-fonts\.test\.mjs/);
  const expoPkg = JSON.parse(readFileSync(join(repoRoot, "expo", "package.json"), "utf8"));
  for (const script of [
    "dev",
    "start",
    "android",
    "ios",
    "build",
    "test",
    "eas-build-pre-install",
  ]) {
    assert.match(expoPkg.scripts[script], /\.\.\/scripts\/assemble-fonts\.mjs/, script);
  }
  assert.equal(expoPkg.scripts.fonts, "node ../scripts/assemble-fonts.mjs");
  const gitignore = readFileSync(join(repoRoot, ".gitignore"), "utf8");
  assert.match(gitignore, /^public\/fonts\/\*\.woff2$/m);
  assert.match(gitignore, /^expo\/assets\/fonts\/\*\.ttf$/m);
  assert.match(
    readFileSync(join(repoRoot, "expo", ".gitignore"), "utf8"),
    /^assets\/fonts\/\*\.ttf$/m,
  );
  assert.match(
    readFileSync(join(repoRoot, ".prettierignore"), "utf8"),
    /^fonts-src\/\*\*\/\*\.b64$/m,
  );
});
