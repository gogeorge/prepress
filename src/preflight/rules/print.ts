import { MEASURED_MM } from "../geometry.js";
import { inkPlates, isSpot, isTechnical, PAPER, resolveInk, totalInk } from "../../inks/index.js";
import { formatMm, mmToPt, round } from "../../units/index.js";
import type { DielineNode, Level, LineNode, PanelNode, PreflightRule, RuleFinding, TextNode } from "../types.js";
import { backgroundInkAt } from "./background.js";

/** Default total ink limit (C+M+Y+K), in percent. Typical for coated stock in offset. */
export const DEFAULT_MAX_TOTAL_INK = 300;

export const totalInkRule: PreflightRule = {
  id: "print.totalInk",
  description: `Each ink's total coverage (C+M+Y+K) must not exceed the InkProvider's maxTotalInk (default ${DEFAULT_MAX_TOTAL_INK}%).`,
  check(doc) {
    const limit = doc.maxTotalInk ?? DEFAULT_MAX_TOTAL_INK;
    const level: Level = doc.maxTotalInk === undefined ? "warn" : "error";
    const basis = doc.maxTotalInk === undefined ? `maxTotalInk not set, assuming ${DEFAULT_MAX_TOTAL_INK}%` : "maxTotalInk";
    const out: RuleFinding[] = [];
    const reported = new Set<string>();
    for (const n of doc.nodes) {
      for (const name of n.inks) {
        if (reported.has(name) || name === PAPER) continue;
        const ink = doc.inks[name];
        if (!ink || !isProcess(ink)) continue;
        const total = totalInk(ink);
        if (total > limit + 1e-6) {
          reported.add(name);
          out.push({
            level,
            node: n.id,
            bbox: n.bbox,
            message: `Ink "${name}" (${ink.cmyk.join("/")}) has ${round(total, 1)}% total coverage, above the ${limit}% limit (${basis}). Heavy builds dry slowly and set off; reduce the CMY under the black.`,
          });
        }
      }
    }
    return out;
  },
};

/** Text below this size, in points, should print on a single plate. */
export const REGISTRATION_TEXT_PT = 8;
/** Lines thinner than this, in mm, should print on a single plate. */
export const REGISTRATION_LINE_MM = 0.3;

const isProcess = (ink: { type?: string }) => ink.type === undefined || ink.type === "process";

export const registrationRule: PreflightRule = {
  id: "print.registration",
  description: `Text under ${REGISTRATION_TEXT_PT} pt and lines under ${REGISTRATION_LINE_MM} mm should print on one plate, and should not be reversed out of a multi-plate background.`,
  check(doc) {
    const out: RuleFinding[] = [];
    const plates = (name: string) => {
      const ink = resolveInk(name, doc.inks);
      return ink && isProcess(ink) && name !== PAPER ? inkPlates(ink) : [];
    };
    for (const n of doc.nodes) {
      let what: string;
      if (n.kind === "text") {
        const t = n as TextNode;
        if (t.empty || t.fontSizeMm === null || mmToPt(t.fontSizeMm) >= REGISTRATION_TEXT_PT - 1e-6) continue;
        what = `${round(mmToPt(t.fontSizeMm), 1)} pt text`;
      } else if (n.kind === "line") {
        const l = n as LineNode;
        if (l.strokeWidthMm >= REGISTRATION_LINE_MM - MEASURED_MM) continue;
        what = `${formatMm(l.strokeWidthMm)} line`;
      } else continue;
      for (const ink of n.inks) {
        if (ink === PAPER) {
          const bg = backgroundInkAt(doc, n.bbox);
          const p = plates(bg);
          if (p.length > 1) {
            out.push({
              level: "warn",
              node: n.id,
              bbox: n.bbox,
              message: `${capital(what)} is reversed out of "${bg}", which prints on ${p.length} plates (${p.join(", ")}); slight misregistration will fill it in. Use a single-plate background or larger type.`,
            });
          }
          continue;
        }
        const p = plates(ink);
        if (p.length > 1) {
          out.push({
            level: "warn",
            node: n.id,
            bbox: n.bbox,
            message: `${capital(what)} in "${ink}" prints on ${p.length} plates (${p.join(", ")}); slight misregistration will blur it. Use a single-plate ink (or a spot colour) for fine detail.`,
          });
        }
      }
    }
    return out;
  },
};

export interface LineWidthOptions {
  /** Thinnest positive line (ink on a lighter background), in mm. Default 0.1 mm (≈ 0.28 pt). */
  min?: number;
  /** Thinnest reversed line (paper out of ink), in mm. Default 0.2 mm. */
  minReversed?: number;
  /** Issue level. Default "warn". */
  level?: Level;
}

/** Creates a line-weight rule with process-specific limits (flexo usually needs more than offset). */
export function lineWidthRule(options: LineWidthOptions = {}): PreflightRule {
  const min = options.min ?? 0.1;
  const minReversed = options.minReversed ?? 0.2;
  const level = options.level ?? "warn";
  return {
    id: "print.lineWidth",
    description: `Lines must be at least ${min} mm (${minReversed} mm when reversed out of an ink).`,
    check(doc) {
      const out: RuleFinding[] = [];
      for (const n of doc.nodes) {
        if (n.kind !== "line") continue;
        const l = n as LineNode;
        const reversed = l.inks.includes(PAPER);
        const required = reversed ? minReversed : min;
        if (l.strokeWidthMm < required - MEASURED_MM) {
          const pt = round(Math.ceil(mmToPt(required) * 100) / 100, 2);
          out.push({
            level,
            node: l.id,
            bbox: l.bbox,
            message: `${reversed ? "Reversed line" : "Line"} is ${formatMm(l.strokeWidthMm, 3)} (${round(mmToPt(l.strokeWidthMm), 2)} pt) thick; lines under ${formatMm(required, 2)} may break up or disappear in print.`,
            fix: { description: `Set thickness to ${pt} pt`, prop: "thickness", value: pt },
          });
        }
      }
      return out;
    },
  };
}

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const specialInksRule: PreflightRule = {
  id: "print.specialInks",
  description:
    "Printed die lines use a technical spot ink and load correctly; underprint uses a spot ink; technical inks are used only for die lines.",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const n of doc.nodes) {
      if (n.kind === "dieline") {
        const d = n as DielineNode;
        if (d.error) {
          out.push({ level: "error", node: d.id, message: `Die line will not be exported: ${d.error}.` });
          continue;
        }
        if (d.paths === 0) out.push({ level: "warn", node: d.id, bbox: d.bbox, message: "The die line SVG has no paths, rectangles, lines or other shapes to export." });
        for (const name of d.inks) {
          const ink = doc.inks[name];
          if (!ink) continue; // inkLimit reports undeclared inks
          if (!isSpot(ink)) {
            out.push({
              level: "error",
              node: d.id,
              bbox: d.bbox,
              message: `Die line ink "${name}" is a process ink, so the die line would print with the artwork. Declare it as { type: "spot", technical: true }.`,
            });
          } else if (!ink.technical) {
            out.push({
              level: "warn",
              node: d.id,
              bbox: d.bbox,
              message: `Die line ink "${name}" is not marked technical: true, so it counts as a printing ink.`,
            });
          }
        }
        continue;
      }
      if (n.kind === "panel") {
        const u = (n as PanelNode).underprint;
        if (u) {
          const ink = doc.inks[u.ink];
          if (ink && !isSpot(ink)) {
            out.push({
              level: "warn",
              node: n.id,
              bbox: u.rect,
              message: `Underprint ink "${u.ink}" is a process ink. White or metallic underprint needs its own plate: declare it as { type: "spot" }.`,
            });
          }
        }
      }
      for (const name of n.inks) {
        if (isTechnical(doc.inks[name])) {
          out.push({
            level: "error",
            node: n.id,
            bbox: n.bbox,
            message: `"${name}" is a technical (non-printing) ink; content in it will not appear on the printed label.`,
          });
        }
      }
    }
    return out;
  },
};
