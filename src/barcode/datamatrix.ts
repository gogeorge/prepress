/**
 * Data Matrix ECC 200 (ISO/IEC 16022) encoder. Pure: no DOM.
 *
 * ASCII encodation (digit pairs packed, extended characters shifted), FNC1
 * for GS1 DataMatrix, square symbols 10×10 to 144×144 and the six
 * rectangular sizes. Module placement follows ISO/IEC 16022 Annex F.
 */
import type { MatrixSymbol } from "./qr.js";

interface SymbolSize {
  rows: number;
  cols: number;
  /** Data region size (without finder and clock tracks). */
  regionRows: number;
  regionCols: number;
  dataCodewords: number;
  eccCodewords: number;
  /** Interleaved Reed–Solomon blocks. */
  blocks: number;
}

const sq = (n: number, region: number, data: number, ecc: number, blocks = 1): SymbolSize => ({
  rows: n, cols: n, regionRows: region, regionCols: region, dataCodewords: data, eccCodewords: ecc, blocks,
});
const rect = (rows: number, cols: number, rr: number, rc: number, data: number, ecc: number): SymbolSize => ({
  rows, cols, regionRows: rr, regionCols: rc, dataCodewords: data, eccCodewords: ecc, blocks: 1,
});

export const SQUARE_SIZES: readonly SymbolSize[] = [
  sq(10, 8, 3, 5), sq(12, 10, 5, 7), sq(14, 12, 8, 10), sq(16, 14, 12, 12), sq(18, 16, 18, 14),
  sq(20, 18, 22, 18), sq(22, 20, 30, 20), sq(24, 22, 36, 24), sq(26, 24, 44, 28),
  sq(32, 14, 62, 36), sq(36, 16, 86, 42), sq(40, 18, 114, 48), sq(44, 20, 144, 56), sq(48, 22, 174, 68),
  sq(52, 24, 204, 84, 2), sq(64, 14, 280, 112, 2), sq(72, 16, 368, 144, 4), sq(80, 18, 456, 192, 4),
  sq(88, 20, 576, 224, 4), sq(96, 22, 696, 272, 4), sq(104, 24, 816, 336, 6),
  sq(120, 18, 1050, 408, 6), sq(132, 20, 1304, 496, 8), sq(144, 22, 1558, 620, 10),
];

export const RECTANGULAR_SIZES: readonly SymbolSize[] = [
  rect(8, 18, 6, 16, 5, 7), rect(8, 32, 6, 14, 10, 11), rect(12, 26, 10, 24, 16, 14),
  rect(12, 36, 10, 16, 22, 18), rect(16, 36, 14, 16, 32, 24), rect(16, 48, 14, 22, 49, 28),
];

/** FNC1 codeword, also the GS1 separator. */
const FNC1 = 232;

/**
 * ASCII encodation. In GS1 mode the data starts with FNC1, and every GS
 * (\x1d) in the text becomes FNC1. Characters above U+007F are written as
 * ISO-8859-1 (the Data Matrix default character set) with an upper shift;
 * characters outside ISO-8859-1 would need ECI, which is not supported.
 */
export function dataMatrixCodewords(text: string, gs1 = false): number[] {
  const bytes = [...text].map((ch) => {
    const c = ch.codePointAt(0)!;
    if (c > 0xff) throw new Error(`Data Matrix cannot encode "${ch}" without ECI; use ISO-8859-1 characters`);
    return c;
  });
  const out: number[] = gs1 ? [FNC1] : [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const n = bytes[i + 1];
    if (b >= 48 && b <= 57 && n !== undefined && n >= 48 && n <= 57) {
      out.push(130 + (b - 48) * 10 + (n - 48));
      i++;
    } else if (gs1 && b === 0x1d) out.push(FNC1);
    else if (b < 128) out.push(b + 1);
    else out.push(235, b - 127); // upper shift
  }
  return out;
}

// Reed–Solomon over GF(256) with the Data Matrix polynomial 0x12D.
const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x12d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function rsGenerator(n: number): number[] {
  // Coefficients of prod_{i=1..n} (x + α^i), highest degree first, leading 1 dropped.
  let g = [1];
  for (let i = 1; i <= n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] = next[j]! ^ g[j]!;
      next[j + 1] = next[j + 1]! ^ mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  return g.slice(1);
}

function rsEcc(data: readonly number[], n: number): number[] {
  const gen = rsGenerator(n);
  const ecc = new Array<number>(n).fill(0);
  for (const d of data) {
    const f = d ^ ecc[0]!;
    ecc.shift();
    ecc.push(0);
    for (let j = 0; j < n; j++) ecc[j] = ecc[j]! ^ mul(gen[j]!, f);
  }
  return ecc;
}

/** Module placement (ISO/IEC 16022 Annex F): codeword-bit ids 10·chr+bit, or 1 for fixed dark, 0 for light. */
function placement(nrow: number, ncol: number): Int32Array {
  const a = new Int32Array(nrow * ncol);
  const module = (row: number, col: number, chr: number, bit: number) => {
    if (row < 0) {
      row += nrow;
      col += 4 - ((nrow + 4) % 8);
    }
    if (col < 0) {
      col += ncol;
      row += 4 - ((ncol + 4) % 8);
    }
    a[row * ncol + col] = 10 * chr + bit;
  };
  const utah = (row: number, col: number, chr: number) => {
    module(row - 2, col - 2, chr, 1);
    module(row - 2, col - 1, chr, 2);
    module(row - 1, col - 2, chr, 3);
    module(row - 1, col - 1, chr, 4);
    module(row - 1, col, chr, 5);
    module(row, col - 2, chr, 6);
    module(row, col - 1, chr, 7);
    module(row, col, chr, 8);
  };
  const corner = (chr: number, cells: Array<[number, number]>) => cells.forEach(([r, c], i) => module(r, c, chr, i + 1));
  let chr = 1, row = 4, col = 0;
  do {
    if (row === nrow && col === 0)
      corner(chr++, [[nrow - 1, 0], [nrow - 1, 1], [nrow - 1, 2], [0, ncol - 2], [0, ncol - 1], [1, ncol - 1], [2, ncol - 1], [3, ncol - 1]]);
    if (row === nrow - 2 && col === 0 && ncol % 4)
      corner(chr++, [[nrow - 3, 0], [nrow - 2, 0], [nrow - 1, 0], [0, ncol - 4], [0, ncol - 3], [0, ncol - 2], [0, ncol - 1], [1, ncol - 1]]);
    if (row === nrow - 2 && col === 0 && ncol % 8 === 4)
      corner(chr++, [[nrow - 3, 0], [nrow - 2, 0], [nrow - 1, 0], [0, ncol - 2], [0, ncol - 1], [1, ncol - 1], [2, ncol - 1], [3, ncol - 1]]);
    if (row === nrow + 4 && col === 2 && !(ncol % 8))
      corner(chr++, [[nrow - 1, 0], [nrow - 1, ncol - 1], [0, ncol - 3], [0, ncol - 2], [0, ncol - 1], [1, ncol - 3], [1, ncol - 2], [1, ncol - 1]]);
    do {
      if (row < nrow && col >= 0 && !a[row * ncol + col]) utah(row, col, chr++);
      row -= 2;
      col += 2;
    } while (row >= 0 && col < ncol);
    row += 1;
    col += 3;
    do {
      if (row >= 0 && col < ncol && !a[row * ncol + col]) utah(row, col, chr++);
      row += 2;
      col -= 2;
    } while (row < nrow && col >= 0);
    row += 3;
    col += 1;
  } while (row < nrow || col < ncol);
  if (!a[nrow * ncol - 1]) a[nrow * ncol - 1] = a[nrow * ncol - ncol - 2] = 1;
  return a;
}

export interface DataMatrixOptions {
  /** GS1 DataMatrix: FNC1 first, GS (\x1d) in the text as the FNC1 separator. Default false. */
  gs1?: boolean;
  /** "square" (default) or "rectangle" (falls back to square when the data does not fit a rectangle). */
  shape?: "square" | "rectangle";
}

export interface DataMatrix extends MatrixSymbol {
  dataCodewords: number;
}

/** Encodes text as Data Matrix ECC 200. Throws when it does not fit in 144×144. */
export function encodeDataMatrix(text: string, options: DataMatrixOptions = {}): DataMatrix {
  const data = dataMatrixCodewords(text, options.gs1);
  const sizes = options.shape === "rectangle" ? [...RECTANGULAR_SIZES, ...SQUARE_SIZES] : SQUARE_SIZES;
  const size = sizes.find((s) => s.dataCodewords >= data.length);
  if (!size) throw new Error(`Data too long for Data Matrix (${data.length} codewords; the maximum is 1558)`);

  // Pad: 129 first, then the 253-state randomised pad.
  const cw = [...data];
  if (cw.length < size.dataCodewords) cw.push(129);
  while (cw.length < size.dataCodewords) {
    const r = ((149 * (cw.length + 1)) % 253) + 1;
    const p = 129 + r;
    cw.push(p > 254 ? p - 254 : p);
  }

  // Error correction, interleaved over the blocks.
  const eccPerBlock = size.eccCodewords / size.blocks;
  const all = [...cw, ...new Array<number>(size.eccCodewords).fill(0)];
  // 144×144 has two shorter blocks, and its error correction stream starts
  // with block 8 (ISO/IEC 16022 §5.7.2; ZXing reads it the same way).
  const rotate = size.rows === 144 ? 8 : 0;
  for (let b = 0; b < size.blocks; b++) {
    const blockData = cw.filter((_, i) => i % size.blocks === b);
    const slot = (b - rotate + size.blocks) % size.blocks;
    rsEcc(blockData, eccPerBlock).forEach((e, j) => (all[size.dataCodewords + j * size.blocks + slot] = e));
  }

  // Place the codewords in the mapping matrix.
  const regionsV = size.rows / (size.regionRows + 2);
  const regionsH = size.cols / (size.regionCols + 2);
  const nrow = size.regionRows * regionsV;
  const ncol = size.regionCols * regionsH;
  const map = placement(nrow, ncol);
  const mapped = (r: number, c: number) => {
    const v = map[r * ncol + c]!;
    if (v === 1) return true;
    if (v === 0) return false;
    const chr = Math.floor(v / 10), bit = v % 10;
    return ((all[chr - 1]! >> (8 - bit)) & 1) === 1;
  };

  // Build the symbol: finder (solid left and bottom) and clock track (alternating top and right) per region.
  const modules = Array.from({ length: size.rows }, () => new Array<boolean>(size.cols).fill(false));
  const rh = size.regionRows + 2, rw = size.regionCols + 2;
  for (let y = 0; y < size.rows; y++)
    for (let x = 0; x < size.cols; x++) {
      const ry = y % rh, rx = x % rw;
      let dark: boolean;
      if (rx === 0 || ry === rh - 1) dark = true;
      else if (ry === 0) dark = rx % 2 === 0;
      else if (rx === rw - 1) dark = ry % 2 === 1;
      else dark = mapped(Math.floor(y / rh) * size.regionRows + ry - 1, Math.floor(x / rw) * size.regionCols + rx - 1);
      modules[y]![x] = dark;
    }
  return { width: size.cols, height: size.rows, modules, quietZone: 1, dataCodewords: data.length };
}
