import { MEASURED_MM } from "../geometry.js";
import { formatMm, round } from "../../units/index.js";
import type { PanelNode, PreflightDocument, PreflightNode, PreflightRule, QuantityUnit, RuleFinding, TextNode } from "../types.js";

/** Roles that EU 1169/2011 Art. 13(5) requires in the same field of vision. */
export const SAME_FIELD_ROLES = ["name", "netQuantity", "alcohol"] as const;

const texts = (doc: PreflightDocument) => doc.nodes.filter((n): n is TextNode => n.kind === "text" && !(n as TextNode).empty);

function faceOf(doc: PreflightDocument, n: PreflightNode): string {
  if (n.panel === undefined) return "(artboard)";
  const p = doc.nodes.find((x): x is PanelNode => x.kind === "panel" && (x as PanelNode).name === n.panel);
  return p?.face ?? n.panel;
}

export const fieldOfVisionRule: PreflightRule = {
  id: "eu1169.fieldOfVision",
  description:
    "The name of the food, the net quantity and (for drinks over 1.2% vol) the alcohol strength must be in the same field of vision (EU 1169/2011, Art. 13(5)). Group panels seen together with the Panel `face` prop.",
  check(doc) {
    const found = texts(doc).filter((t) => t.role !== undefined && (SAME_FIELD_ROLES as readonly string[]).includes(t.role));
    const roles = [...new Set(found.map((t) => t.role!))];
    if (roles.length < 2) return [];
    // Roles present on each face. The same text may appear on several faces;
    // one face that carries all of them is enough.
    const faces = new Map<string, Set<string>>();
    for (const t of found) {
      const f = faceOf(doc, t);
      if (!faces.has(f)) faces.set(f, new Set());
      faces.get(f)!.add(t.role!);
    }
    if ([...faces.values()].some((r) => r.size === roles.length)) return [];
    // Report against the face with the most roles (preferring the one with the name).
    const [bestFace, bestRoles] = [...faces].sort((x, y) => y[1].size - x[1].size || Number(y[1].has("name")) - Number(x[1].has("name")))[0]!;
    const missing = roles.filter((r) => !bestRoles.has(r));
    return found
      .filter((t) => missing.includes(t.role!))
      .map((t) => ({
        level: "error" as const,
        node: t.id,
        bbox: t.bbox,
        message: `"${t.role}" is on face "${faceOf(doc, t)}", not with ${[...bestRoles].map((r) => `"${r}"`).join(", ")} on face "${bestFace}"; the name, net quantity and alcohol strength must be in the same field of vision. If these panels are seen together, give them the same Panel face.`,
      }));
  },
};

const TO_BASE: Record<QuantityUnit, number> = { g: 1, kg: 1000, ml: 1, cl: 10, l: 1000 };

/** Reads a nominal quantity such as "500 g", "1,5 l" or "75cl" from text. */
export function parseQuantity(text: string): { value: number; unit: QuantityUnit } | undefined {
  const m = /(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)\b/i.exec(text.replace(/(\d)[\s  ](?=\d{3}\b)/g, "$1"));
  if (!m) return undefined;
  return { value: parseFloat(m[1]!.replace(",", ".")), unit: m[2]!.toLowerCase() as QuantityUnit };
}

/**
 * Minimum height of the figures of the nominal quantity, in mm, for a
 * quantity in grams or millilitres (Directive 76/211/EEC, Annex I, 3.1).
 */
export function minFigureHeightMm(gramsOrMl: number): number {
  if (gramsOrMl <= 50) return 2;
  if (gramsOrMl <= 200) return 3;
  if (gramsOrMl <= 1000) return 4;
  return 6;
}

export const netQuantityHeightRule: PreflightRule = {
  id: "eu.netQuantityHeight",
  description:
    "Figures of the net quantity must be at least 2 mm (≤ 50 g/ml), 3 mm (≤ 200), 4 mm (≤ 1000) or 6 mm high (Directive 76/211/EEC, Annex I, 3.1). Applies to text with role \"netQuantity\".",
  check(doc) {
    const out: RuleFinding[] = [];
    for (const t of texts(doc)) {
      if (t.role !== "netQuantity") continue;
      const q = t.quantity ?? (t.text ? parseQuantity(t.text) : undefined);
      if (!q) {
        out.push({ level: "warn", node: t.id, bbox: t.bbox, message: 'Could not read the nominal quantity; pass quantity={{ value, unit }} so the figure height can be checked.' });
        continue;
      }
      const base = q.value * TO_BASE[q.unit];
      const required = minFigureHeightMm(base);
      if (t.figureHeightMm === undefined) continue;
      if (t.figureHeightMm === null) {
        out.push({ level: "warn", node: t.id, bbox: t.bbox, message: "Could not measure the height of the figures; check it manually." });
        continue;
      }
      if (t.figureHeightMm < required - MEASURED_MM) {
        const unitLabel = q.unit === "g" || q.unit === "kg" ? "g" : "ml";
        // Size that reaches the required height, from the measured figure height per point.
        const ratio = t.fontSizeMm && t.figureHeightMm > 0 ? t.figureHeightMm / t.fontSizeMm : undefined;
        const minPt = ratio ? round(Math.ceil(((required / ratio) * 72) / 25.4 * 10) / 10, 1) : undefined;
        const f: RuleFinding = {
          level: "error",
          node: t.id,
          bbox: t.bbox,
          message: `Figures are ${formatMm(t.figureHeightMm)} high; a nominal quantity of ${round(base, 1)} ${unitLabel} needs at least ${formatMm(required, 0)}.${minPt ? ` Use at least ${minPt} pt in this font.` : ""}`,
        };
        if (minPt) f.fix = { description: `Set size to ${minPt} pt`, prop: "size", value: minPt };
        out.push(f);
      }
    }
    return out;
  },
};

export interface ParticularsOptions {
  /**
   * Roles that must be present and non-empty. Each entry is a role, or
   * alternatives separated by "|" (any one satisfies it). Default: the
   * EU 1169/2011 Art. 9(1) particulars that apply to most prepacked food,
   * reduced to the Art. 16(2) list when the largest surface is under 10 cm².
   */
  roles?: readonly string[];
}

/** Art. 9(1) particulars needed on most prepacked food (conditional ones such as origin or storage are left out). */
export const EU_PARTICULARS = ["name", "ingredients", "netQuantity", "bestBefore|useBy", "operator", "nutrition"] as const;
/** Art. 16(2): packaging whose largest surface is under 10 cm². */
export const EU_SMALL_PACK_PARTICULARS = ["name", "ingredients|allergens", "netQuantity", "bestBefore|useBy"] as const;

/**
 * Checks that every mandatory particular is on the label, by role. Not in
 * `defaultRules`: which particulars apply depends on the product, so add it
 * yourself (or use `euFoodRules`) and adjust `roles`.
 */
export function particularsRule(options: ParticularsOptions = {}): PreflightRule {
  return {
    id: "eu1169.particulars",
    description: "Every mandatory food information particular is present (EU 1169/2011, Art. 9 and 16).",
    check(doc) {
      const small = doc.artboard.largestSurfaceCm2 !== undefined && doc.artboard.largestSurfaceCm2 < 10;
      const required = options.roles ?? (small ? EU_SMALL_PACK_PARTICULARS : EU_PARTICULARS);
      const present = new Set(texts(doc).map((t) => t.role).filter((r): r is string => r !== undefined));
      const out: RuleFinding[] = [];
      for (const entry of required) {
        const alternatives = entry.split("|");
        if (alternatives.some((r) => present.has(r))) continue;
        out.push({
          level: "error",
          node: doc.artboard.id,
          message: `No text with role ${alternatives.map((r) => `"${r}"`).join(" or ")}${small && !options.roles ? " (required even below 10 cm², Art. 16(2))" : ""}.`,
        });
      }
      return out;
    },
  };
}
