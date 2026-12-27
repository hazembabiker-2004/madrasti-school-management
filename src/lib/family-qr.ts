// Minimal QR encoder for the family invite link (byte mode,
// error-correction level M, versions 1-6).
//
// Why hand-rolled: the invite QR is the only QR in the product,
// the URL is short and known-shaped (/join?code=…), and adding a
// dependency for one printed square would widen the supply chain
// the quality gate guards. Versions 1-6 at level M hold up to 105
// bytes -- far beyond an invite URL on any realistic school
// domain. A longer input returns null and the admin surface shows
// the link and short code instead of a broken square; it never
// renders a QR that does not scan.
//
// The construction follows the QR specification directly: GF(256)
// Reed-Solomon over primitive polynomial 0x11D, block interleaving
// per the level-M table, function patterns, all eight masks tried
// and scored by the four penalty rules, BCH format information.

const ECC_PER_BLOCK_M: readonly number[] = [0, 10, 16, 26, 18, 24, 16];
const BLOCKS_M: readonly number[] = [0, 1, 1, 1, 2, 2, 4];
const ALIGNMENT: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
];
export const QR_MAX_VERSION = 6;
/** Byte-mode capacity at level M, version 6. */
export const QR_MAX_BYTES = 105;

function totalCodewords(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return Math.floor(result / 8);
}

function dataCapacityBits(version: number): number {
  return (
    totalCodewords(version) * 8 -
    ECC_PER_BLOCK_M[version]! * BLOCKS_M[version]! * 8 -
    remainderBits(version)
  );
}

function remainderBits(version: number): number {
  return [0, 0, 7, 7, 7, 7, 7][version]!;
}

// GF(256) arithmetic.
function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z & 0xff;
}

function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < result.length) result[j] = result[j]! ^ result[j + 1]!;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] = result[i]! ^ gfMultiply(coef, factor);
    });
  }
  return result;
}

class BitBuffer {
  private bits: boolean[] = [];
  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits.push(((value >>> i) & 1) !== 0);
  }
  get length(): number {
    return this.bits.length;
  }
  toBytes(): number[] {
    const bytes: number[] = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | (this.bits[i + j] ? 1 : 0);
      bytes.push(byte);
    }
    return bytes;
  }
}

function dataCodewords(bytes: readonly number[], version: number): number[] {
  const capacity = dataCapacityBits(version);
  const buffer = new BitBuffer();
  buffer.append(0x4, 4); // byte mode
  buffer.append(bytes.length, 8); // length bits, versions 1-9
  for (const byte of bytes) buffer.append(byte, 8);
  buffer.append(0, Math.min(4, capacity - buffer.length));
  buffer.append(0, (8 - (buffer.length % 8)) % 8);
  const pads = [0xec, 0x11];
  for (let i = 0; buffer.length < capacity; i ^= 1) buffer.append(pads[i]!, 8);
  return buffer.toBytes();
}

function interleavedCodewords(data: readonly number[], version: number): number[] {
  const blocks = BLOCKS_M[version]!;
  const eccLen = ECC_PER_BLOCK_M[version]!;
  const total = totalCodewords(version);
  const shortBlockLen = Math.floor(total / blocks);
  const longBlocks = total % blocks;
  const divisor = reedSolomonDivisor(eccLen);
  const blockData: number[][] = [];
  const blockEcc: number[][] = [];
  let offset = 0;
  for (let i = 0; i < blocks; i++) {
    const dataLen = shortBlockLen - eccLen + (i >= blocks - longBlocks ? 1 : 0);
    const block = data.slice(offset, offset + dataLen);
    offset += dataLen;
    blockData.push(block);
    blockEcc.push(reedSolomonRemainder(block, divisor));
  }
  const result: number[] = [];
  const maxData = Math.max(...blockData.map((b) => b.length));
  for (let i = 0; i < maxData; i++)
    for (const block of blockData) if (i < block.length) result.push(block[i]!);
  for (let i = 0; i < eccLen; i++) for (const block of blockEcc) result.push(block[i]!);
  return result;
}

type Grid = { size: number; modules: boolean[][]; isFunction: boolean[][] };

function makeGrid(version: number): Grid {
  const size = version * 4 + 17;
  return {
    size,
    modules: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
    isFunction: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
  };
}

function setFunction(grid: Grid, x: number, y: number, dark: boolean): void {
  if (x >= 0 && x < grid.size && y >= 0 && y < grid.size) {
    grid.modules[y]![x] = dark;
    grid.isFunction[y]![x] = true;
  }
}

function drawFunctionPatterns(grid: Grid, version: number): void {
  const { size } = grid;
  for (let i = 0; i < size; i++) {
    setFunction(grid, 6, i, i % 2 === 0);
    setFunction(grid, i, 6, i % 2 === 0);
  }
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(grid, cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  const align = ALIGNMENT[version]!;
  for (const cy of align)
    for (const cx of align) {
      const corner =
        (cx === align[0] && cy === align[0]) ||
        (cx === align[0] && cy === align[align.length - 1]) ||
        (cx === align[align.length - 1] && cy === align[0]);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          setFunction(grid, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  drawFormatBits(grid, 0); // reserve format cells
}

function drawFormatBits(grid: Grid, mask: number): void {
  const { size } = grid;
  // Level M format bits: error-correction indicator 00.
  const data = mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) setFunction(grid, 8, i, bit(i));
  setFunction(grid, 8, 7, bit(6));
  setFunction(grid, 8, 8, bit(7));
  setFunction(grid, 7, 8, bit(8));
  for (let i = 9; i < 15; i++) setFunction(grid, 14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) setFunction(grid, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) setFunction(grid, 8, size - 15 + i, bit(i));
  setFunction(grid, 8, size - 8, true); // dark module
}

function placeData(grid: Grid, codewords: readonly number[]): void {
  const { size } = grid;
  const totalBits = codewords.length * 8;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!grid.isFunction[y]![x] && i < totalBits) {
          grid.modules[y]![x] = ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

function applyMask(grid: Grid, mask: number): void {
  const { size } = grid;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (grid.isFunction[y]![x]) continue;
      let invert: boolean;
      switch (mask) {
        case 0:
          invert = (x + y) % 2 === 0;
          break;
        case 1:
          invert = y % 2 === 0;
          break;
        case 2:
          invert = x % 3 === 0;
          break;
        case 3:
          invert = (x + y) % 3 === 0;
          break;
        case 4:
          invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
          break;
        case 5: {
          const p = x * y;
          invert = (p % 2) + (p % 3) === 0;
          break;
        }
        case 6: {
          const p = x * y;
          invert = ((p % 2) + (p % 3)) % 2 === 0;
          break;
        }
        default: {
          const p = x * y;
          invert = (((x + y) % 2) + (p % 3)) % 2 === 0;
          break;
        }
      }
      if (invert) grid.modules[y]![x] = !grid.modules[y]![x];
    }
}

function penaltyScore(grid: Grid): number {
  const { size, modules } = grid;
  let score = 0;
  const runHistory = (line: readonly boolean[]): number => {
    let penalty = 0;
    let runColor = line[0]!;
    let runLen = 1;
    const history: number[] = [];
    const terminate = (len: number) => {
      history.push(len);
      if (history.length > 7) history.shift();
      // Finder-like 1:1:3:1:1 pattern with a 4-module light margin.
      if (history.length >= 7) {
        const [a, b, c, d, e, f, g] = history as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        const core = a === b && b === d && d === e && c === a * 3;
        if (core && f >= a * 4 && g >= a) penalty += 40;
        if (core && g >= a * 4 && f >= a) penalty += 40;
      }
    };
    for (let i = 1; i < line.length; i++) {
      if (line[i] === runColor) runLen++;
      else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        terminate(runLen);
        runColor = line[i]!;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
    terminate(runLen);
    return penalty;
  };
  for (let y = 0; y < size; y++) score += runHistory(modules[y]!);
  for (let x = 0; x < size; x++) score += runHistory(modules.map((row) => row[x]!));
  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y]![x];
      if (
        color === modules[y]![x + 1] &&
        color === modules[y + 1]![x] &&
        color === modules[y + 1]![x + 1]
      )
        score += 3;
    }
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

export type QrMatrix = { version: number; size: number; modules: boolean[][] };

/**
 * Encode text as a QR matrix (true = dark module), or null when it
 * does not fit versions 1-6 at level M. Deterministic: the same
 * invite link always prints the same square.
 */
export function encodeQrMatrix(text: string): QrMatrix | null {
  const bytes = [...new TextEncoder().encode(text)];
  if (bytes.length === 0 || bytes.length > QR_MAX_BYTES) return null;
  let version = 1;
  while (version <= QR_MAX_VERSION && 4 + 8 + bytes.length * 8 > dataCapacityBits(version))
    version++;
  if (version > QR_MAX_VERSION) return null;
  const codewords = interleavedCodewords(dataCodewords(bytes, version), version);

  let best: Grid | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    const grid = makeGrid(version);
    drawFunctionPatterns(grid, version);
    placeData(grid, codewords);
    applyMask(grid, mask);
    drawFormatBits(grid, mask);
    const score = penaltyScore(grid);
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  return best ? { version, size: best.size, modules: best.modules } : null;
}

/** SVG path for the dark modules, with a quiet-zone margin. */
export function qrSvgPath(matrix: QrMatrix, margin = 2): { path: string; viewBox: string } {
  const parts: string[] = [];
  matrix.modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) parts.push(`M${x + margin} ${y + margin}h1v1h-1z`);
    });
  });
  const extent = matrix.size + margin * 2;
  return { path: parts.join(""), viewBox: `0 0 ${extent} ${extent}` };
}
