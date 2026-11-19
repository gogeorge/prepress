/**
 * Colour stage: turns ink references into device colours. Pure: no DOM.
 *
 * Ships an RGB pass (ink previews) and a CMYK pass: process inks become
 * DeviceCMYK, spot inks become Separation colour spaces with their CMYK
 * build as the alternate (or are converted to process on request), and the
 * registration ink becomes the /All separation.
 */
import { isSpot, isTechnical, parseColor, REGISTRATION, resolveInk, separationName, type InkMap } from "../inks/index.js";
import type { Primitive } from "./types.js";

export type DeviceColor = (
  | { space: "rgb"; r: number; g: number; b: number }
  | { space: "cmyk"; c: number; m: number; y: number; k: number }
  | {
      space: "separation";
      /** Separation (plate) name; "All" for registration. */
      name: string;
      /** Tint, 0–1. */
      tint: number;
      /** DeviceCMYK alternate at full tint, each channel 0–1. */
      alternate: readonly [number, number, number, number];
    }
) & {
  /** Overprint instead of knocking out the inks beneath. */
  overprint?: boolean;
};

export interface ColorPass {
  name: string;
  /** Maps an ink name (or a raw CSS colour) to a device colour. Return null when it cannot be mapped. */
  resolve(fill: string, inks: InkMap): DeviceColor | null;
}

const rgbFromCss = (css: string): DeviceColor | null => {
  const c = parseColor(css);
  return c ? { space: "rgb", r: c[0] / 255, g: c[1] / 255, b: c[2] / 255 } : null;
};

/** Ink previews as RGB. Overprint is ignored. */
export const rgbColorPass: ColorPass = {
  name: "rgb",
  resolve(fill, inks) {
    const ink = resolveInk(fill, inks);
    return rgbFromCss(ink ? ink.preview : fill);
  },
};

export interface CmykColorPassOptions {
  /** "separation" (default) keeps spot inks as their own plates; "process" converts them to their CMYK builds. */
  spots?: "separation" | "process";
}

/**
 * Creates a CMYK colour pass. Process inks become DeviceCMYK; spot inks become
 * Separation colour spaces (or DeviceCMYK with `spots: "process"`); the
 * registration ink becomes /All. Raw (undeclared) colours fall back to RGB.
 */
export function createCmykColorPass(options: CmykColorPassOptions = {}): ColorPass {
  const spots = options.spots ?? "separation";
  return {
    name: spots === "process" ? "cmyk-process" : "cmyk",
    resolve(fill, inks) {
      if (fill === REGISTRATION) return { space: "separation", name: "All", tint: 1, alternate: [1, 1, 1, 1] };
      const ink = resolveInk(fill, inks);
      if (!ink) return rgbFromCss(fill);
      const [c, m, y, k] = ink.cmyk.map((v) => v / 100) as [number, number, number, number];
      const color: DeviceColor =
        isSpot(ink) && spots === "separation"
          ? { space: "separation", name: separationName(fill, ink), tint: 1, alternate: [c, m, y, k] }
          : { space: "cmyk", c, m, y, k };
      if (ink.overprint) color.overprint = true;
      return color;
    },
  };
}

/** CMYK pass with spot inks as separations. */
export const cmykColorPass: ColorPass = createCmykColorPass();

export type ColoredPrimitive = Primitive & { color: DeviceColor };

const MAGENTA: DeviceColor = { space: "rgb", r: 1, g: 0, b: 1 };

/** The ink (or raw colour) a primitive is painted with. */
export function primitiveInk(p: Primitive): string {
  return p.kind === "line" || p.kind === "circle" || p.kind === "path" ? p.stroke : p.fill;
}

/** Applies a colour pass. Unmappable fills become magenta and are reported in `warnings`. */
export function applyColorPass(primitives: readonly Primitive[], pass: ColorPass, inks: InkMap, warnings: string[]): ColoredPrimitive[] {
  const reported = new Set<string>();
  return primitives.map((p) => {
    const fill = primitiveInk(p);
    let color = pass.resolve(fill, inks);
    if (!color) {
      color = MAGENTA;
      if (!reported.has(fill)) {
        reported.add(fill);
        warnings.push(`Colour "${fill}" could not be mapped by the ${pass.name} colour pass; drawn in magenta.`);
      }
    } else if (!resolveInk(fill, inks) && !reported.has(fill)) {
      reported.add(fill);
      warnings.push(`Colour "${fill}" is not a declared ink; exported as RGB.`);
    }
    return { ...p, color };
  });
}

/**
 * Moves objects that must survive the inks printed over them to the top of
 * the page, set to overprint: underprint (e.g. white under the artwork on
 * clear film) and technical inks such as die lines. That is the usual way to
 * hand them to a RIP: an object knocks out the separations beneath it unless
 * it overprints, so a die line or white plate drawn underneath would be cut
 * away by the artwork. Only separations are moved; in RGB or process output
 * they stay where they are, which renders as a proof.
 */
export function arrangeLayers(items: ColoredPrimitive[], inks: InkMap): ColoredPrimitive[] {
  const lift = (p: ColoredPrimitive) =>
    p.color.space === "separation" && p.color.name !== "All" && ((p.kind === "rect" && p.underprint === true) || isTechnical(resolveInk(primitiveInk(p), inks)));
  const top = items.filter(lift);
  if (!top.length) return items;
  const rest = items.filter((p) => !lift(p));
  return [...rest, ...top.map((p) => ({ ...p, color: { ...p.color, overprint: true } }))];
}
