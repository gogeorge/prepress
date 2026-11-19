/**
 * Ink model. Pure: safe to import from server components.
 *
 * An ink is a named colour that will be printed. Process inks are CMYK
 * builds; spot inks are separate plates (Pantone colours, white, varnish,
 * die lines). Components always reference inks by name.
 */

export type Cmyk = readonly [c: number, m: number, y: number, k: number];

interface InkBase {
  /** CMYK build, each channel 0–100. For spot inks, the alternate used for proofs and process conversion. */
  cmyk: Cmyk;
  /** Colour used to render the ink on screen (any CSS hex colour). */
  preview: string;
  /** Optional human-readable name, e.g. "Brand red". */
  label?: string;
  /**
   * Print over the inks beneath instead of knocking them out (only in CMYK
   * output). Usual for black text, varnish, white underprint and die lines.
   * Default false.
   */
  overprint?: boolean;
}

export interface ProcessInk extends InkBase {
  /** Defaults to "process". */
  type?: "process";
}

export interface SpotInk extends InkBase {
  type: "spot";
  /**
   * Separation name as the printer knows it, e.g. "PANTONE 485 C", "White",
   * "CutContour". Default: the ink's key in the ink map.
   */
  separation?: string;
  /**
   * A non-printing ink, such as a cutting die line: it is exported as its own
   * separation but does not count towards `maxInks`. Default false.
   */
  technical?: boolean;
}

export type Ink = ProcessInk | SpotInk;
export type InkMap = Record<string, Ink>;

/**
 * Reserved ink name for "no ink": the unprinted substrate. Use it for
 * knocked-out (reversed) text. It never counts towards `maxInks`.
 */
export const PAPER = "paper";

/** Ink used for crop and registration marks: 100% on every plate. */
export const REGISTRATION = "registration";

export const PAPER_INK: Ink = { cmyk: [0, 0, 0, 0], preview: "#ffffff", label: "Paper (no ink)" };
export const REGISTRATION_INK: Ink = { cmyk: [100, 100, 100, 100], preview: "#000000", label: "Registration" };

/** Default inks used when no InkProvider is present. */
export const DEFAULT_INKS: InkMap = { black: { cmyk: [0, 0, 0, 100], preview: "#000000" } };

export type Rgb = readonly [r: number, g: number, b: number];

/** Parses #rgb, #rrggbb, rgb() and rgba() strings. Returns null for anything else or fully transparent colours. */
export function parseColor(input: string): Rgb | null {
  const s = input.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) {
    const [r, g, b] = [...m[1]!].map((c) => parseInt(c + c, 16));
    return [r!, g!, b!];
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) {
    if (m[2] === "00") return null;
    const n = parseInt(m[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (a === 0) return null;
    }
    return [Math.round(+m[1]!), Math.round(+m[2]!), Math.round(+m[3]!)];
  }
  if (s === "black") return [0, 0, 0];
  if (s === "white") return [255, 255, 255];
  return null;
}

/** Returns true for colours a browser reports as transparent. */
export function isTransparent(input: string): boolean {
  const s = input.trim().toLowerCase();
  return s === "transparent" || parseColor(s) === null;
}

function sameRgb(a: Rgb, b: Rgb, tolerance = 1): boolean {
  return Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance && Math.abs(a[2] - b[2]) <= tolerance;
}

/**
 * Finds the declared ink whose preview matches a rendered colour.
 * Returns undefined when the colour does not correspond to any ink.
 */
export function inkForColor(color: string, inks: InkMap): string | undefined {
  const rgb = parseColor(color);
  if (!rgb) return undefined;
  for (const [name, ink] of Object.entries(inks)) {
    const p = parseColor(ink.preview);
    if (p && sameRgb(p, rgb)) return name;
  }
  const paper = parseColor(PAPER_INK.preview)!;
  if (sameRgb(paper, rgb)) return PAPER;
  return undefined;
}

/** Resolves an ink by name, including the reserved paper and registration inks. */
export function resolveInk(name: string, inks: InkMap): Ink | undefined {
  if (name === PAPER) return inks[PAPER] ?? PAPER_INK;
  if (name === REGISTRATION) return REGISTRATION_INK;
  return inks[name];
}

const PLATE_NAMES = ["C", "M", "Y", "K"] as const;

/** Sum of an ink's CMYK channels, in percent (total area coverage of a solid). */
export function totalInk(ink: Ink): number {
  return ink.cmyk.reduce((a, b) => a + b, 0);
}

/**
 * Process plates that carry a significant share of an ink (at least
 * `threshold` percent), e.g. ["M", "Y"] for a red. Misregistration between
 * these plates is what blurs small text and fine lines.
 */
export function inkPlates(ink: Ink, threshold = 10): string[] {
  return PLATE_NAMES.filter((_, i) => ink.cmyk[i]! >= threshold);
}

/** True for spot inks. */
export function isSpot(ink: Ink | undefined): ink is SpotInk {
  return ink?.type === "spot";
}

/** True for non-printing technical inks such as die lines. */
export function isTechnical(ink: Ink | undefined): boolean {
  return isSpot(ink) && ink.technical === true;
}

/** Separation name of a spot ink: its `separation`, or its key in the ink map. */
export function separationName(name: string, ink: SpotInk): string {
  return ink.separation ?? name;
}

/** Separation names that a spot ink must not use: the process plates and the PDF reserved names. */
const RESERVED_SEPARATIONS = new Set(["cyan", "magenta", "yellow", "black", "all", "none"]);

/** Returns a list of problems with an ink map (empty when valid). */
export function validateInks(inks: InkMap): string[] {
  const problems: string[] = [];
  const separations = new Map<string, string>();
  for (const [name, ink] of Object.entries(inks)) {
    if (name === REGISTRATION) problems.push(`"${REGISTRATION}" is a reserved ink name`);
    if (ink.type !== undefined && ink.type !== "process" && ink.type !== "spot") problems.push(`Ink "${name}" has unknown type "${String(ink.type)}"`);
    if (isSpot(ink)) {
      const sep = separationName(name, ink);
      if (!sep.trim()) problems.push(`Spot ink "${name}" has an empty separation name`);
      if (RESERVED_SEPARATIONS.has(sep.trim().toLowerCase())) problems.push(`Spot ink "${name}" cannot use the reserved separation name "${sep}"`);
      const other = separations.get(sep);
      if (other !== undefined) problems.push(`Spot inks "${other}" and "${name}" share the separation name "${sep}"`);
      separations.set(sep, name);
    }
    if (!Array.isArray(ink.cmyk) || ink.cmyk.length !== 4 || ink.cmyk.some((v) => !(v >= 0 && v <= 100))) {
      problems.push(`Ink "${name}" must have four CMYK values between 0 and 100`);
    }
    if (!parseColor(ink.preview)) problems.push(`Ink "${name}" has an invalid preview colour "${ink.preview}"`);
  }
  return problems;
}
