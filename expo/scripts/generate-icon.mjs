// Generates the app icons (1024x1024) from the same geometry as
// assets/icon.svg, with no dependencies beyond Node itself:
//   assets/icon.png                      full-bleed iOS / store icon
//   assets/adaptive-icon.png             Android adaptive foreground,
//                                        transparent, page inside the
//                                        safe zone so launcher masks
//                                        never crop the register page
//   assets/adaptive-icon-monochrome.png  Android themed-icon silhouette
//                                        (alpha only; the system tints it)
//
// Why a generator: the GitHub snapshot push used for this repository
// carries UTF-8 text only, so a binary PNG cannot be committed through
// it. The icon therefore lives in the repo as text (this script + the
// SVG source) and the PNGs are produced deterministically wherever they
// are needed: `bun run icon` locally, and automatically before an EAS
// build via the eas-build-pre-install hook in package.json.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 1024;
const COVER = [0x17, 0x5c, 0x3a, 255];
const PAPER = [0xff, 0xfd, 0xf8, 255];
const INK = [0x1e, 0x2b, 0x26, 255];
const STAMP = [0xa8, 0x3a, 0x28, 255];
const BRASS = [0x8a, 0x64, 0x14, 255];
const SILHOUETTE = [0, 0, 0, 255];
const ERASE = [0, 0, 0, 0];

// A tiny RGBA rasterizer. `scale`/`offset` map the 1024-space drawing
// coordinates onto the canvas, so the adaptive variants reuse the exact
// same geometry shrunk into the Android safe zone.
function canvas(scale = 1, offset = 0) {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const at = (v) => Math.round(offset + v * scale);
  function set(x, y, [r, g, b, a]) {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = a;
  }
  return {
    pixels,
    fill(color) {
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) set(x, y, color);
    },
    rect(x0, y0, x1, y1, color) {
      for (let y = at(y0); y < at(y1); y++) for (let x = at(x0); x < at(x1); x++) set(x, y, color);
    },
    rounded(x0, y0, x1, y1, radius, color) {
      const [ax, ay, bx, by, r] = [
        at(x0),
        at(y0),
        at(x1),
        at(y1),
        Math.max(1, at(radius) - offset),
      ];
      for (let y = ay; y < by; y++) {
        for (let x = ax; x < bx; x++) {
          const cx = Math.max(ax + r, Math.min(x, bx - r - 1));
          const cy = Math.max(ay + r, Math.min(y, by - r - 1));
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y, color);
        }
      }
    },
    ring(cx, cy, radius, width, color) {
      const [ax, ay] = [at(cx), at(cy)];
      const r = radius * scale;
      const w = Math.max(2, width * scale);
      for (let y = Math.floor(ay - r - w); y <= ay + r + w; y++) {
        for (let x = Math.floor(ax - r - w); x <= ax + r + w; x++) {
          if (Math.abs(Math.hypot(x - ax, y - ay) - r) <= w / 2) set(x, y, color);
        }
      }
    },
    disc(cx, cy, radius, color) {
      const [ax, ay] = [at(cx), at(cy)];
      const r = radius * scale;
      for (let y = Math.floor(ay - r); y <= ay + r; y++) {
        for (let x = Math.floor(ax - r); x <= ax + r; x++) {
          if (Math.hypot(x - ax, y - ay) <= r) set(x, y, color);
        }
      }
    },
  };
}

// Board-green cover, paper page with ink edge, red margin rule (start
// edge in RTL), brass ruled lines, stamp ring closing the page. In
// monochrome the page is one silhouette and the rules are cut out.
function drawPage(c, palette) {
  c.rounded(232, 152, 792, 872, 28, palette.edge);
  c.rounded(246, 166, 778, 858, 20, palette.page);
  c.rect(658, 166, 670, 858, palette.margin);
  for (const y of [325, 465, 605]) c.rect(312, y, 600, y + 10, palette.rule);
  c.ring(456, 752, 58, 16, palette.stamp);
  c.disc(456, 752, 16, palette.stamp);
}

const full = canvas();
full.fill(COVER);
drawPage(full, { edge: INK, page: PAPER, margin: STAMP, rule: BRASS, stamp: STAMP });

// Adaptive foreground: the whole 1024 drawing shrunk to 66% and centred
// (Android masks may crop everything outside the centre safe zone), on
// transparency over the adaptiveIcon backgroundColor in app.json.
const SAFE = 0.66;
const offset = (SIZE - SIZE * SAFE) / 2;
const adaptive = canvas(SAFE, offset);
drawPage(adaptive, { edge: INK, page: PAPER, margin: STAMP, rule: BRASS, stamp: STAMP });

const monochrome = canvas(SAFE, offset);
drawPage(monochrome, {
  edge: SILHOUETTE,
  page: SILHOUETTE,
  margin: ERASE,
  rule: ERASE,
  stamp: ERASE,
});
// The stamp centre stays solid so the mark reads at small sizes.
monochrome.disc(456, 752, 16, SILHOUETTE);

// Minimal PNG encoder: IHDR + deflated IDAT (filter 0 per scanline) + IEND.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
  for (let y = 0; y < SIZE; y++) {
    raw[y * (1 + SIZE * 4)] = 0;
    Buffer.from(pixels.buffer, y * SIZE * 4, SIZE * 4).copy(raw, y * (1 + SIZE * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
for (const [name, pixels] of [
  ["icon.png", full.pixels],
  ["adaptive-icon.png", adaptive.pixels],
  ["adaptive-icon-monochrome.png", monochrome.pixels],
]) {
  const png = encodePng(pixels);
  writeFileSync(join(assets, name), png);
  console.log(`${name} written: ${png.length} bytes, ${SIZE}x${SIZE}`);
}
