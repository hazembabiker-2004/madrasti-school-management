// Generates assets/icon.png (1024x1024) from the same geometry as
// assets/icon.svg, with no dependencies beyond Node itself.
//
// Why a generator: the GitHub snapshot push used for this repository
// carries UTF-8 text only, so a binary PNG cannot be committed through
// it. The icon therefore lives in the repo as text (this script + the
// SVG source) and the PNG is produced deterministically wherever it is
// needed: `bun run icon` locally, and automatically before an EAS build
// via the eas-build-pre-install hook in package.json.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 1024;
const COVER = [0x17, 0x5c, 0x3a];
const PAPER = [0xff, 0xfd, 0xf8];
const INK = [0x1e, 0x2b, 0x26];
const STAMP = [0xa8, 0x3a, 0x28];
const BRASS = [0x8a, 0x64, 0x14];

const pixels = new Uint8Array(SIZE * SIZE * 4);
function set(x, y, [r, g, b]) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const i = (y * SIZE + x) * 4;
  pixels[i] = r;
  pixels[i + 1] = g;
  pixels[i + 2] = b;
  pixels[i + 3] = 255;
}
function fillRect(x0, y0, x1, y1, color) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, color);
}
function roundedPage(x0, y0, x1, y1, radius, color) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const cx = Math.max(x0 + radius, Math.min(x, x1 - radius - 1));
      const cy = Math.max(y0 + radius, Math.min(y, y1 - radius - 1));
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) set(x, y, color);
    }
  }
}
function ring(cx, cy, radius, width, color) {
  for (let y = cy - radius - width; y <= cy + radius + width; y++) {
    for (let x = cx - radius - width; x <= cx + radius + width; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (Math.abs(d - radius) <= width / 2) set(x, y, color);
    }
  }
}
function disc(cx, cy, radius, color) {
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) set(x, y, color);
    }
  }
}

// Board-green cover, paper page with ink edge, red margin rule (start
// edge in RTL), brass ruled lines, stamp ring closing the page.
fillRect(0, 0, SIZE, SIZE, COVER);
roundedPage(232, 152, 792, 872, 28, INK);
roundedPage(246, 166, 778, 858, 20, PAPER);
fillRect(658, 166, 670, 858, STAMP);
for (const y of [325, 465, 605]) fillRect(312, y, 600, y + 10, BRASS);
ring(456, 752, 58, 16, STAMP);
disc(456, 752, 16, STAMP);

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
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "icon.png");
writeFileSync(target, png);
console.log(`icon.png written: ${png.length} bytes, ${SIZE}x${SIZE}`);
