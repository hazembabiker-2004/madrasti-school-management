// Generate the PWA PNG icons (192, 512, apple-touch 180) at build time.
//
// Why generated instead of committed: the repository is pushed as text,
// so binary PNGs cannot ride along. This script is plain Node with no
// dependencies — it draws the «دفتر المدرسة» register mark (the same
// geometry as public/favicon.svg and BrandMark: bound-cover green, paper
// leaves, brass spine, stamp-red margin line and dot) by distance-field
// rasterization and encodes PNG with node:zlib. It runs from the `dev`
// and `build` package scripts before Vite copies public/ into the
// output, and the generated files are git-ignored.
//
// Usage: node scripts/generate-pwa-icons.mjs [output-dir]
// Default output dir: public/icons (relative to the repository root).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ICONS = [
  { file: "icon-192.png", size: 192 },
  { file: "icon-512.png", size: 512 },
  { file: "apple-touch-icon.png", size: 180 },
];

// Colours from public/favicon.svg (the register identity).
const COVER = [0x17, 0x3b, 0x2a];
const PAPER = [0xf3, 0xef, 0xe3];
const BRASS = [0xdb, 0xb5, 0x63];
const STAMP = [0xe0, 0x8a, 0x76];

// Geometry in the favicon's 64x64 grid.
const BOOK_OUTLINE = (() => {
  // Open register: two leaves meeting at the spine, cubic top/bottom
  // edges sampled into a polyline (mirrors the favicon path).
  const cubic = (p0, p1, p2, p3, steps = 16) => {
    const points = [];
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const u = 1 - t;
      points.push([
        u ** 3 * p0[0] + 3 * u ** 2 * t * p1[0] + 3 * u * t ** 2 * p2[0] + t ** 3 * p3[0],
        u ** 3 * p0[1] + 3 * u ** 2 * t * p1[1] + 3 * u * t ** 2 * p2[1] + t ** 3 * p3[1],
      ]);
    }
    return points;
  };
  return [
    [32, 17],
    ...cubic([32, 17], [27.4, 14.1], [22, 13.2], [16.5, 14]),
    [16.5, 47],
    ...cubic([16.5, 47], [22, 46.2], [27.4, 47.1], [32, 50]),
    ...cubic([32, 50], [36.6, 47.1], [42, 46.2], [47.5, 47]),
    [47.5, 14],
    ...cubic([47.5, 14], [42, 13.2], [36.6, 14.1], [32, 17]),
  ];
})();

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

// Segments with precomputed boxes: outside a segment's box grown by the
// widest stroke, its exact distance cannot affect coverage, so most
// segments are rejected with four comparisons instead of a projection.
const BOOK_SEGMENTS = BOOK_OUTLINE.slice(0, -1).map(([ax, ay], i) => {
  const [bx, by] = BOOK_OUTLINE[i + 1];
  return {
    ax,
    ay,
    bx,
    by,
    minX: Math.min(ax, bx) - 3,
    maxX: Math.max(ax, bx) + 3,
    minY: Math.min(ay, by) - 3,
    maxY: Math.max(ay, by) + 3,
  };
});

function polylineDistance(px, py) {
  let best = Infinity;
  for (const segment of BOOK_SEGMENTS) {
    if (px < segment.minX || px > segment.maxX) continue;
    if (py < segment.minY || py > segment.maxY) continue;
    const distance = segmentDistance(px, py, segment.ax, segment.ay, segment.bx, segment.by);
    if (distance < best) best = distance;
  }
  return best;
}

// Coverage of a stroke/fill whose signed distance is `distance` grid
// units (negative inside), anti-aliased over one output pixel.
function coverage(distance, size) {
  const pixel = 64 / size;
  return Math.min(1, Math.max(0, 0.5 - distance / pixel));
}

function blend(base, color, alpha) {
  if (alpha <= 0) return base;
  return base.map((channel, i) => Math.round(channel + (color[i] - channel) * alpha));
}

function pixelColor(gx, gy, size) {
  let color = COVER;
  // Paper leaves outline, stroke width 3.2.
  color = blend(color, PAPER, coverage(polylineDistance(gx, gy) - 1.6, size));
  // Stamp-red margin line on the start leaf, stroke width 2.4.
  color = blend(
    color,
    STAMP,
    coverage(segmentDistance(gx, gy, 43.5, 15.2, 43.5, 47.8) - 1.2, size),
  );
  // Brass spine, stroke width 3.2.
  color = blend(color, BRASS, coverage(segmentDistance(gx, gy, 32, 17, 32, 50) - 1.6, size));
  // The head of the «م»: cover-filled circle, paper ring (r=5, width 3.2).
  const head = Math.hypot(gx - 32, gy - 24);
  color = blend(color, COVER, coverage(head - 5, size));
  color = blend(color, PAPER, coverage(Math.abs(head - 5) - 1.6, size));
  // Stamp dot.
  color = blend(color, STAMP, coverage(Math.hypot(gx - 22, gy - 42) - 2.4, size));
  return color;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  let offset = 0;
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0; // filter: none
    offset += 1;
    const gy = ((y + 0.5) / size) * 64;
    for (let x = 0; x < size; x += 1) {
      const gx = ((x + 0.5) / size) * 64;
      const [r, g, b] = pixelColor(gx, gy, size);
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = 255;
      offset += 4;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function generatePwaIcons(outputDir) {
  mkdirSync(outputDir, { recursive: true });
  for (const { file, size } of ICONS) {
    writeFileSync(join(outputDir, file), encodePng(size));
  }
  return ICONS.map(({ file }) => file);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  generatePwaIcons(process.argv[2] ?? join(root, "public", "icons"));
}
