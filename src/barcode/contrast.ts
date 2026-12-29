/**
 * Rough barcode contrast estimate from CMYK builds. Pure: no DOM.
 *
 * Retail scanners read with red light (about 660 nm). Cyan and black absorb
 * red; magenta and yellow mostly reflect it, which is why red or orange bars
 * do not scan. Inks are modelled as transparent filters over the paper.
 * This is an estimate for early warnings, not a verification: use an
 * ISO/IEC 15416 barcode verifier on a printed proof.
 */
import { PAPER, resolveInk, type InkMap } from "../inks/index.js";

/** Typical reflectance of white coated paper under red light. */
export const PAPER_REFLECTANCE = 0.85;

/** Fraction of red light each channel at 100% absorbs. */
const ABSORPTION = { c: 0.92, m: 0.1, y: 0.02, k: 0.95 };

/** Fraction of red light passed by an ink film with this CMYK build (0–100 each). */
function transmission(cmyk: readonly number[]): number {
  const [c, m, y, k] = cmyk.map((v) => v / 100) as [number, number, number, number];
  return (1 - ABSORPTION.c * c) * (1 - ABSORPTION.m * m) * (1 - ABSORPTION.y * y) * (1 - ABSORPTION.k * k);
}

/**
 * Estimated reflectance (0–1) under red light of an ink printed on the
 * substrate. The substrate is the `paper` ink: white unless the ink map
 * declares `paper` with a CMYK build that describes it (e.g. kraft board).
 */
export function redReflectance(ink: string, inks: InkMap): number {
  const paper = resolveInk(PAPER, inks);
  const base = PAPER_REFLECTANCE * transmission(paper?.cmyk ?? [0, 0, 0, 0]);
  if (ink === PAPER) return base;
  const def = resolveInk(ink, inks);
  return def ? base * transmission(def.cmyk) : NaN;
}

export interface ContrastEstimate {
  /** Reflectance of the background (Rmax). */
  background: number;
  /** Reflectance of the bars (Rmin). */
  bars: number;
  /** Symbol contrast, Rmax − Rmin (ISO/IEC 15416). */
  symbolContrast: number;
  /** ISO/IEC 15416 symbol contrast grade from the estimate: 4 (A) to 0 (F). */
  grade: 0 | 1 | 2 | 3 | 4;
}

/** Estimates the symbol contrast of bars in `barInk` on `backgroundInk`. */
export function estimateContrast(barInk: string, backgroundInk: string, inks: InkMap): ContrastEstimate {
  const background = redReflectance(backgroundInk, inks);
  const bars = redReflectance(barInk, inks);
  const sc = background - bars;
  const grade = sc >= 0.7 ? 4 : sc >= 0.55 ? 3 : sc >= 0.4 ? 2 : sc >= 0.2 ? 1 : 0;
  return { background, bars, symbolContrast: sc, grade };
}
