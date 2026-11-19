import {
  EAN13_QUIET_LEFT,
  EAN13_QUIET_RIGHT,
  EAN13_X_MAX_MM,
  EAN13_X_MIN_MM,
  EAN13_X_NOMINAL_MM,
  validateEan13,
} from "../../barcode/ean13.js";
import { estimateContrast } from "../../barcode/contrast.js";
import { PAPER } from "../../inks/index.js";
import { formatMm, round } from "../../units/index.js";
import { backgroundInkAt } from "./background.js";
import { intersect, trimRect } from "../geometry.js";
import type { BarcodeNode, PreflightNode, PreflightRule, Rect, RuleFinding } from "../types.js";

const barcodes = (nodes: PreflightNode[]): BarcodeNode[] =>
  nodes.filter((n): n is BarcodeNode => n.kind === "barcode" && n.symbology === "ean13");

export const xDimensionRule: PreflightRule = {
  id: "gs1.xDimension",
  description: `EAN-13 X-dimension must be between ${EAN13_X_MIN_MM} mm and ${EAN13_X_MAX_MM} mm (${EAN13_X_NOMINAL_MM} mm = 100% magnification).`,
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of barcodes(doc.nodes)) {
      const x = b.xDimensionMm;
      if (x < EAN13_X_MIN_MM - 1e-6 || x > EAN13_X_MAX_MM + 1e-6) {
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

export const quietZoneRule: PreflightRule = {
  id: "gs1.quietZone",
  description: "EAN-13 needs a quiet zone of at least 11X on the left and 7X on the right, inside the trim, with nothing intruding.",
  check(doc) {
    const out: RuleFinding[] = [];
    const trim = trimRect(doc.artboard.trim);
    for (const b of barcodes(doc.nodes)) {
      const sides: Array<[string, Rect, number, number]> = [
        ["left", b.quietZones.left, EAN13_QUIET_LEFT, EAN13_QUIET_LEFT * b.xDimensionMm],
        ["right", b.quietZones.right, EAN13_QUIET_RIGHT, EAN13_QUIET_RIGHT * b.xDimensionMm],
      ];
      for (const [side, zone, modules, required] of sides) {
        const visible = intersect(zone, trim);
        const available = visible ? Math.min(visible.width, zone.width) : 0;
        if (available < required - 0.005) {
          out.push({
            level: "error",
            node: b.id,
            bbox: zone,
            message: `${side === "left" ? "Left" : "Right"} quiet zone is ${formatMm(available)} inside the trim; needs ${formatMm(required)} (${modules}X).`,
          });
        }
        for (const other of doc.nodes) {
          if (other === b || other.kind === "panel") continue;
          const hit = intersect(zone, other.bbox);
          if (hit) {
            out.push({
              level: "error",
              node: b.id,
              bbox: hit,
              message: `"${other.id}" intrudes ${formatMm(hit.width)} into the ${side} quiet zone (${modules}X = ${formatMm(required)} must stay clear).`,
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
  description: "EAN-13 value must be 13 digits with a valid GS1 check digit (12 digits get one computed).",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of barcodes(doc.nodes)) {
      const v = validateEan13(b.value);
      if (!v.valid) {
        const f: RuleFinding = { level: "error", node: b.id, bbox: b.bbox, message: v.message + "." };
        if (v.reason === "checkDigit") {
          const fixed = v.digits.slice(0, 12) + v.expected;
          f.fix = { description: `Set value to ${fixed}`, prop: "value", value: fixed };
        }
        out.push(f);
      }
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
  description: "EAN-13 bars should be printed at their full height for the magnification; truncated symbols scan poorly at the checkout.",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const b of barcodes(doc.nodes)) {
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
