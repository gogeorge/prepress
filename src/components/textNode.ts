"use client";

import { inkForColor, parseColor, PAPER } from "../inks/index.js";
import { collectBackgrounds, collectTextRuns, type TextRun } from "../measure/text.js";
import { describeFont } from "../measure/metrics.js";
import { union } from "../preflight/geometry.js";
import type { TextNode } from "../preflight/types.js";
import type { Primitive, TextPrimitive } from "../export/types.js";
import { mmToPt } from "../units/index.js";
import type { MeasureEnv, MeasuredNode } from "./context.js";

export interface TextNodeOptions {
  component: string;
  panel: string | undefined;
  ink: string;
  /** Colour the component applied for `ink` (its preview). */
  appliedColor: string;
  mandatory: boolean;
  role?: string;
  overflowMm?: number;
  missingTranslations?: string[];
  locale?: string;
  quantity?: TextNode["quantity"];
}

function sameColor(a: string, b: string) {
  const x = parseColor(a);
  const y = parseColor(b);
  return !!x && !!y && x.every((v, i) => Math.abs(v - y[i]!) <= 1);
}

/** Measures a text component's DOM into a preflight TextNode. */
export function measureTextNode(el: Element, env: MeasureEnv, o: TextNodeOptions): MeasuredNode {
  const runs = collectTextRuns(el, env.toMm);
  const bbox = union(runs.map((r) => r.rect)) ?? env.toMm(el.getBoundingClientRect());
  const inks = new Set<string>([o.ink]);
  const undeclared = new Set<string>();
  for (const r of runs) {
    const ink = inkForColor(r.color, env.inks);
    if (ink) inks.add(ink);
    else if (!sameColor(r.color, o.appliedColor)) undeclared.add(r.color);
  }
  for (const bg of collectBackgrounds(el)) {
    const ink = inkForColor(bg, env.inks);
    // Backgrounds inside text components are not exported; only Panel backgrounds print.
    undeclared.add(ink && ink !== PAPER ? `${bg} (background inside text; use a Panel background)` : bg);
  }

  let smallest: TextRun | undefined;
  let measurable = runs.length > 0;
  for (const r of runs) {
    if (!r.metrics) {
      measurable = false;
      continue;
    }
    if (!smallest || r.metrics.xHeightRatio * r.fontSizeMm < smallest.metrics!.xHeightRatio * smallest.fontSizeMm) smallest = r;
  }

  const node: TextNode = {
    id: "",
    kind: "text",
    component: o.component,
    bbox,
    inks: [...inks],
    mandatory: o.mandatory,
    xHeightMm: measurable && smallest ? smallest.metrics!.xHeightRatio * smallest.fontSizeMm : null,
    fontSizeMm: smallest?.fontSizeMm ?? null,
    xHeightRatio: smallest?.metrics?.xHeightRatio ?? null,
    empty: runs.length === 0,
  };
  if (smallest) node.font = `${describeFont(smallest.family, mmToPt(smallest.fontSizeMm), smallest.weight)}, x-height from ${smallest.metrics!.xHeightSource}`;
  if (o.panel !== undefined) node.panel = o.panel;
  if (undeclared.size) node.undeclaredColors = [...undeclared];
  if (o.role !== undefined) node.role = o.role;
  if (o.overflowMm !== undefined) node.overflowMm = o.overflowMm;
  if (o.missingTranslations?.length) node.missingTranslations = o.missingTranslations;
  if (o.locale !== undefined) node.locale = o.locale;
  if (o.quantity !== undefined) node.quantity = o.quantity;
  if (runs.length) node.text = runs.map((r) => r.text).join(" ");
  const figures = runs.filter((r) => /\d/.test(r.text));
  if (figures.length) {
    const heights = figures.map((r) => (r.metrics?.figureHeightRatio ? r.metrics.figureHeightRatio * r.fontSizeMm : null));
    node.figureHeightMm = heights.includes(null) ? null : Math.min(...(heights as number[]));
  }
  const { id: _id, ...rest } = node;
  return rest;
}

/** Converts a text component's DOM into vector text primitives for export. */
export function paintText(el: Element, env: MeasureEnv): Primitive[] {
  return mergeTextRuns(collectTextRuns(el, env.toMm).map((r) => ({
    kind: "text" as const,
    text: r.text,
    x: r.rect.x,
    baseline: r.baseline,
    fontSize: r.fontSizeMm,
    font: { family: r.family, weight: r.weight, italic: r.italic },
    fill: inkForColor(r.color, env.inks) ?? r.color,
    width: r.rect.width,
    underline: r.underline,
    // Only when set, so display lists without tracking are unchanged.
    ...(r.letterSpacing ? { letterSpacing: r.letterSpacing } : {}),
  })));
}

/** A gap wider than this many ems between two runs on a line is a word space. */
const WORD_GAP_EM = 0.1;
/** A gap wider than this many ems is layout (a column, a tab), not a space, and keeps the runs apart. */
const MAX_JOIN_GAP_EM = 0.6;

/**
 * Joins consecutive runs that continue one another on the same line in the
 * same style into one run.
 *
 * Runs come one per DOM text node, and a framework splits text into nodes
 * freely: `{label}: {value}` is three nodes, and a whitespace-only node between
 * elements is dropped. Left apart, each piece is its own text object in
 * Illustrator ("INGREDIENTE", ":", "Zahăr, unt de cacao,"). A style change
 * still starts a new run, which Illustrator would split at anyway.
 */
export function mergeTextRuns(runs: TextPrimitive[]): TextPrimitive[] {
  const out: TextPrimitive[] = [];
  for (const r of runs) {
    const prev = out[out.length - 1];
    if (prev && prev.width !== undefined && r.width !== undefined && sameStyle(prev, r) && Math.abs(r.baseline - prev.baseline) < 0.01) {
      const gap = r.x - (prev.x + prev.width);
      if (gap > -0.05 && gap < MAX_JOIN_GAP_EM * r.fontSize) {
        out[out.length - 1] = {
          ...prev,
          text: prev.text + (gap > WORD_GAP_EM * r.fontSize ? " " : "") + r.text,
          width: r.x + r.width - prev.x,
        };
        continue;
      }
    }
    out.push(r);
  }
  return out;
}

function sameStyle(a: TextPrimitive, b: TextPrimitive): boolean {
  return (
    a.fontSize === b.fontSize &&
    a.font.family === b.font.family &&
    a.font.weight === b.font.weight &&
    a.font.italic === b.font.italic &&
    a.fill === b.fill &&
    Boolean(a.underline) === Boolean(b.underline) &&
    (a.letterSpacing ?? 0) === (b.letterSpacing ?? 0) &&
    a.align === b.align
  );
}

/** Builds the issue identifier for a component inside a panel. */
export function nodeId(panel: string | undefined, component: string, qualifier?: string): string {
  return `${panel ? panel + "/" : ""}${component}${qualifier ? `[${qualifier}]` : ""}`;
}
