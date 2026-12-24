import { estimateContrast } from "../../barcode/contrast.js";
import { EAN13_X_MAX_MM, EAN13_X_MIN_MM, EAN13_X_NOMINAL_MM } from "../../barcode/ean13.js";
import { parseGs1 } from "../../barcode/gs1.js";
import { LINEAR_SPECS, validateLinear, type LinearSymbology } from "../../barcode/linear.js";
import { PAPER } from "../../inks/index.js";
import { formatMm, round } from "../../units/index.js";
import { intersect, trimRect, MEASURED_MM } from "../geometry.js";
import type { BarcodeNode, Level, PreflightNode, PreflightRule, Rect, RuleFinding } from "../types.js";
import { backgroundInkAt } from "./background.js";

const LINEAR = new Set<string>(["ean13", "ean8", "upca"]);
const isLinear = (b: BarcodeNode): b is BarcodeNode & { symbology: LinearSymbology } => LINEAR.has(b.symbology);
const barcodes = (nodes: PreflightNode[]): BarcodeNode[] => nodes.filter((n): n is BarcodeNode => n.kind === "barcode");
const linear = (nodes: PreflightNode[]) => barcodes(nodes).filter(isLinear);
const label = (b: BarcodeNode) => (isLinear(b) ? LINEAR_SPECS[b.symbology].label : b.symbology === "qr" ? "QR Code" : "Data Matrix");

/** Quiet zone each side, in modules. */
function quietModules(b: BarcodeNode): { left: number; right: number; top?: number; bottom?: number } {
  if (isLinear(b)) return { left: LINEAR_SPECS[b.symbology].quietLeft, right: LINEAR_SPECS[b.symbology].quietRight };
  const q = b.symbology === "qr" ? 4 : 1;
  return { left: q, right: q, top: q, bottom: q };
}

export const xDimensionRule: PreflightRule = {
  id: "gs1.xDimension",
  description: `EAN-13, EAN-8 and UPC-A X-dimension must be between ${EAN13_X_MIN_MM} mm and ${EAN13_X_MAX_MM} mm (${EAN13_X_NOMINAL_MM} mm = 100% magnification).`,
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of linear(doc.nodes)) {
      const x = b.xDimensionMm;
      if (x < EAN13_X_MIN_MM - MEASURED_MM || x > EAN13_X_MAX_MM + MEASURED_MM) {
        // Nearest allowed magnification (assumes the barcode is not scaled with CSS).
        const target = x < EAN13_X_MIN_MM ? 0.8 : 2;
        out.push({
          fix: { description: `Set magnification to ${target}`, prop: "magnification", value: target },
          level: "error",
          node: b.id,
          bbox: b.bbox,
          message: `X-dimension ${formatMm(x, 3)} (${round(x / EAN13_X_NOMINAL_MM * 100, 0)}% magnification) is outside ${EAN13_X_MIN_MM}–${EAN13_X_MAX_MM} mm (80–200%).`,
        });
      }
    }
    return out;
  },
};

export interface ModuleSizeOptions {
  /** Smallest module size, in mm. Default 0.396 mm (retail point of sale). */
  min?: number;
  /** Largest module size, in mm. Default 0.990 mm. */
  max?: number;
  level?: Level;
}

/**
 * Module (X) size of QR Code and Data Matrix symbols. The defaults are the
 * GS1 range for 2D symbols scanned at retail point of sale; other
 * applications (healthcare, direct part marking) use other ranges, so check
 * the GS1 General Specifications symbol specification table for yours.
 */
export function moduleSizeRule(options: ModuleSizeOptions = {}): PreflightRule {
  const min = options.min ?? 0.396;
  const max = options.max ?? 0.99;
  return {
    id: "gs1.moduleSize",
    description: `QR Code and Data Matrix module size must be between ${min} mm and ${max} mm.`,
    check(doc) {
      const out: RuleFinding[] = [];
      for (const b of barcodes(doc.nodes)) {
        if (isLinear(b) || b.encodeError) continue;
        const x = b.xDimensionMm;
        if (x < min - MEASURED_MM || x > max + MEASURED_MM) {
          const target = x < min ? min : max;
          out.push({
            level: options.level ?? "error",
            node: b.id,
            bbox: b.bbox,
            message: `${label(b)} module size ${formatMm(x, 3)} is outside ${min}–${max} mm.`,
            fix: { description: `Set moduleSize to ${target} mm`, prop: "moduleSize", value: target },
          });
        }
      }
      return out;
    },
  };
}

export const quietZoneRule: PreflightRule = {
  id: "gs1.quietZone",
  description: "Barcodes need their quiet zones (EAN-13 11X/7X, EAN-8 7X, UPC-A 9X, QR Code 4X, Data Matrix 1X) inside the trim, with nothing intruding.",
  check(doc) {
    const out: RuleFinding[] = [];
    const trim = trimRect(doc.artboard.trim);
    for (const b of barcodes(doc.nodes)) {
      const q = quietModules(b);
      const sides: Array<[string, Rect | undefined, number | undefined, "width" | "height"]> = [
        ["left", b.quietZones.left, q.left, "width"],
        ["right", b.quietZones.right, q.right, "width"],
        ["top", b.quietZones.top, q.top, "height"],
        ["bottom", b.quietZones.bottom, q.bottom, "height"],
      ];
      for (const [side, zone, modules, dim] of sides) {
        if (!zone || modules === undefined) continue;
        const required = modules * b.xDimensionMm;
        const visible = intersect(zone, trim);
        const available = visible ? Math.min(visible[dim], zone[dim]) : 0;
        if (available < required - 0.005) {
          out.push({
            level: "error",
            node: b.id,
            bbox: zone,
            message: `${side.charAt(0).toUpperCase() + side.slice(1)} quiet zone is ${formatMm(available)} inside the trim; needs ${formatMm(required)} (${modules}X).`,
          });
        }
        for (const other of doc.nodes) {
          if (other === b || other.kind === "panel" || other.kind === "dieline") continue;
          const hit = intersect(zone, other.bbox);
          if (hit) {
            out.push({
              level: "error",
              node: b.id,
              bbox: hit,
              message: `"${other.id}" intrudes ${formatMm(hit[dim])} into the ${side} quiet zone (${modules}X = ${formatMm(required)} must stay clear).`,
            });
          }
        }
      }
    }
    return out;
  },
};

export const checkDigitRule: PreflightRule = {
  id: "gs1.checkDigit",
  description: "Barcode values must be valid: EAN/UPC digits with a correct check digit, GS1 element strings well formed, 2D data within capacity.",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of barcodes(doc.nodes)) {
      if (isLinear(b)) {
        const v = validateLinear(b.symbology, b.value);
        if (!v.valid) {
          const f: RuleFinding = { level: "error", node: b.id, bbox: b.bbox, message: v.message + "." };
          if (v.reason === "checkDigit") {
            const fixed = v.digits.slice(0, -1) + v.expected;
            f.fix = { description: `Set value to ${fixed}`, prop: "value", value: fixed };
          }
          out.push(f);
        }
        continue;
      }
      if (b.gs1) {
        const p = parseGs1(b.value);
        if (!p.valid) {
          out.push({ level: "error", node: b.id, bbox: b.bbox, message: `${p.message}.` });
          continue;
        }
      }
      if (b.encodeError) out.push({ level: "error", node: b.id, bbox: b.bbox, message: `${label(b)} cannot be encoded: ${b.encodeError}.` });
    }
    return out;
  },
};

const GRADE = ["F", "D", "C", "B", "A"] as const;

export const contrastRule: PreflightRule = {
  id: "gs1.contrast",
  description:
    "Barcode bars must be dark under a scanner's red light and the background light: estimated ISO/IEC 15416 symbol contrast grade C (40%) or better.",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of doc.nodes) {
      if (b.kind !== "barcode") continue;
      const bar = (b as BarcodeNode).inks[0];
      if (bar === undefined) continue;
      const bg = backgroundInkAt(doc, (b as BarcodeNode).barsRect);
      const est = estimateContrast(bar, bg, doc.inks);
      if (Number.isNaN(est.symbolContrast)) continue; // undeclared ink: inkLimit reports it
      const pct = (v: number) => `${Math.round(v * 100)}%`;
      const on = bg === PAPER ? "paper" : `"${bg}"`;
      const detail = `bars ${pct(est.bars)}, background ${pct(est.background)} reflectance under red light, estimated from CMYK; confirm with a barcode verifier`;
      if (est.bars >= est.background) {
        out.push({
          level: "error",
          node: b.id,
          bbox: b.bbox,
          message: `Bars in "${bar}" are not darker than the ${on} background to a scanner (${detail}). Print dark bars on a light background.`,
        });
      } else if (est.grade < 2) {
        out.push({
          level: "error",
          node: b.id,
          bbox: b.bbox,
          message: `Symbol contrast ${pct(est.symbolContrast)} (grade ${GRADE[est.grade]}) for "${bar}" bars on ${on} is below the 40% (grade C) minimum (${detail}). Red, orange, yellow and light inks do not scan; use black, dark blue or dark green bars.`,
        });
      } else if (est.grade === 2) {
        out.push({
          level: "warn",
          node: b.id,
          bbox: b.bbox,
          message: `Symbol contrast ${pct(est.symbolContrast)} (grade C) for "${bar}" bars on ${on} is the minimum that passes (${detail}). Darker bars or a lighter background leave more margin.`,
        });
      }
    }
    return out;
  },
};

export const barHeightRule: PreflightRule = {
  id: "gs1.barHeight",
  description: "EAN/UPC bars should be printed at their full height for the magnification; truncated symbols scan poorly at the checkout.",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of linear(doc.nodes)) {
      if (b.barHeightMm === undefined || b.fullBarHeightMm === undefined) continue;
      if (b.barHeightMm < b.fullBarHeightMm - 0.05) {
        const pct = Math.round((b.barHeightMm / b.fullBarHeightMm) * 100);
        out.push({
          level: "warn",
          node: b.id,
          bbox: b.barsRect,
          message: `Bars are ${formatMm(b.barHeightMm)} high, ${pct}% of the ${formatMm(b.fullBarHeightMm)} full height for this X-dimension. GS1 advises against truncating symbols scanned omnidirectionally at retail checkouts; reduce the magnification instead if space is short.`,
        });
      }
    }
    return out;
  },
};
