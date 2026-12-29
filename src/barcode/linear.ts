/**
 * EAN-13, EAN-8 and UPC-A behind one interface. Pure: no DOM.
 */
import {
  EAN13_BAR_HEIGHT_MM,
  EAN13_TOTAL_HEIGHT_MM,
  EAN13_X_NOMINAL_MM,
  encodeEan13,
  L,
  R,
  validateEan13,
  type Ean13Bar,
} from "./ean13.js";
import { gs1CheckDigit } from "./gs1.js";

export type LinearSymbology = "ean13" | "ean8" | "upca";

export interface LinearSpec {
  label: string;
  /** Digits including the check digit. */
  digits: number;
  /** Symbol width in modules, excluding quiet zones. */
  modules: number;
  /** Minimum quiet zones, in modules. */
  quietLeft: number;
  quietRight: number;
  /** Data bar height at 100% magnification, in mm. */
  barHeightMm: number;
}

/** Dimensions from the GS1 General Specifications at 100% magnification (X = 0.330 mm). */
export const LINEAR_SPECS: Record<LinearSymbology, LinearSpec> = {
  ean13: { label: "EAN-13", digits: 13, modules: 95, quietLeft: 11, quietRight: 7, barHeightMm: EAN13_BAR_HEIGHT_MM },
  ean8: { label: "EAN-8", digits: 8, modules: 67, quietLeft: 7, quietRight: 7, barHeightMm: 18.23 },
  upca: { label: "UPC-A", digits: 12, modules: 95, quietLeft: 9, quietRight: 9, barHeightMm: EAN13_BAR_HEIGHT_MM },
};

/** Height of the human-readable digits below the bars at 100%, in mm. */
const HRI_HEIGHT_MM = EAN13_TOTAL_HEIGHT_MM - EAN13_BAR_HEIGHT_MM;

export type LinearValidation =
  | { valid: true; digits: string }
  | { valid: false; reason: "format"; message: string }
  | { valid: false; reason: "checkDigit"; digits: string; expected: number; actual: number; message: string };

/** Validates a value; one digit short is treated as missing its check digit, which is computed. */
export function validateLinear(symbology: LinearSymbology, value: string): LinearValidation {
  if (symbology === "ean13") return validateEan13(value);
  const { digits: n, label } = LINEAR_SPECS[symbology];
  const v = String(value).trim();
  if (new RegExp(`^\\d{${n - 1}}$`).test(v)) return { valid: true, digits: v + gs1CheckDigit(v) };
  if (!new RegExp(`^\\d{${n}}$`).test(v)) return { valid: false, reason: "format", message: `${label} value must be ${n - 1} or ${n} digits, got "${v}"` };
  const expected = gs1CheckDigit(v.slice(0, -1));
  const actual = Number(v.at(-1));
  if (expected !== actual) {
    return { valid: false, reason: "checkDigit", digits: v, expected, actual, message: `${label} check digit is ${actual}, expected ${expected} for ${v.slice(0, -1)}` };
  }
  return { valid: true, digits: v };
}

export interface LinearEncoding {
  digits: string;
  /** "1" (bar) and "0" (space) per module. */
  modules: string;
  bars: Ean13Bar[];
}

function toBars(modules: string, guards: Array<[number, number]>): Ean13Bar[] {
  const bars: Ean13Bar[] = [];
  let i = 0;
  while (i < modules.length) {
    if (modules[i] === "1") {
      let j = i;
      while (j < modules.length && modules[j] === "1") j++;
      const start = i;
      bars.push({ x: i, width: j - i, guard: guards.some(([a, b]) => start >= a && start < b) });
      i = j;
    } else i++;
  }
  return bars;
}

/**
 * Encodes a value into modules. Like `encodeEan13`, it encodes whatever digits
 * it is given, even with a wrong check digit, so a faulty value can be previewed.
 */
export function encodeLinear(symbology: LinearSymbology, value: string): LinearEncoding {
  const v = String(value).trim();
  const n = LINEAR_SPECS[symbology].digits;
  if (symbology === "ean13") return encodeEan13(v);
  let digits = v;
  if (new RegExp(`^\\d{${n - 1}}$`).test(digits)) digits += gs1CheckDigit(digits);
  if (!new RegExp(`^\\d{${n}}$`).test(digits)) throw new Error(`${LINEAR_SPECS[symbology].label} value must be ${n - 1} or ${n} digits, got "${value}"`);
  if (symbology === "upca") {
    // UPC-A is EAN-13 with a leading zero; the first and last characters' bars extend like guards.
    const e = encodeEan13("0" + digits);
    return { digits, modules: e.modules, bars: toBars(e.modules, [[0, 10], [45, 50], [85, 95]]) };
  }
  const d = [...digits].map(Number);
  let modules = "101";
  for (let i = 0; i < 4; i++) modules += L[d[i]!]!;
  modules += "01010";
  for (let i = 4; i < 8; i++) modules += R[d[i]!]!;
  modules += "101";
  return { digits, modules, bars: toBars(modules, [[0, 3], [31, 36], [64, 67]]) };
}

export interface LinearGeometry {
  symbology: LinearSymbology;
  /** X-dimension in mm. */
  x: number;
  quietLeft: number;
  quietRight: number;
  barsWidth: number;
  totalWidth: number;
  barHeight: number;
  guardHeight: number;
  totalHeight: number;
  hriFontSize: number;
  hriBaseline: number;
}

/** Physical dimensions at a magnification (1 = 100%); `barHeightMm` overrides (truncates) the bar height. */
export function linearGeometry(symbology: LinearSymbology, magnification = 1, barHeightMm?: number): LinearGeometry {
  const spec = LINEAR_SPECS[symbology];
  const x = EAN13_X_NOMINAL_MM * magnification;
  const barHeight = barHeightMm ?? spec.barHeightMm * magnification;
  const totalHeight = barHeight + HRI_HEIGHT_MM * magnification;
  return {
    symbology,
    x,
    quietLeft: spec.quietLeft * x,
    quietRight: spec.quietRight * x,
    barsWidth: spec.modules * x,
    totalWidth: (spec.quietLeft + spec.modules + spec.quietRight) * x,
    barHeight,
    guardHeight: barHeight + 5 * x,
    totalHeight,
    hriFontSize: 8 * x,
    hriBaseline: totalHeight - 0.6 * x,
  };
}

export interface HriDigit {
  text: string;
  /** Centre, in mm from the left edge of the quiet zone. */
  x: number;
  /** Font size relative to the geometry's `hriFontSize`. */
  scale: number;
}

/** Human-readable digits and their positions, per the symbology's layout. */
export function linearHri(g: LinearGeometry, digits: string): HriDigit[] {
  const s = g.quietLeft;
  const at = (start: number, i: number) => s + (start + 7 * i + 3.5) * g.x;
  const out: HriDigit[] = [];
  const d = [...digits];
  if (g.symbology === "ean13") {
    out.push({ text: d[0]!, x: s - 4 * g.x, scale: 1 });
    for (let i = 0; i < 6; i++) out.push({ text: d[1 + i]!, x: at(3, i), scale: 1 });
    for (let i = 0; i < 6; i++) out.push({ text: d[7 + i]!, x: at(50, i), scale: 1 });
  } else if (g.symbology === "ean8") {
    for (let i = 0; i < 4; i++) out.push({ text: d[i]!, x: at(3, i), scale: 1 });
    for (let i = 0; i < 4; i++) out.push({ text: d[4 + i]!, x: at(36, i), scale: 1 });
  } else {
    out.push({ text: d[0]!, x: s - 4 * g.x, scale: 0.7 });
    for (let i = 1; i < 6; i++) out.push({ text: d[i]!, x: at(3, i), scale: 1 });
    for (let i = 0; i < 5; i++) out.push({ text: d[6 + i]!, x: at(50, i), scale: 1 });
    out.push({ text: d[11]!, x: s + (95 + 4) * g.x, scale: 0.7 });
  }
  return out;
}
