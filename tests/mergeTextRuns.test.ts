import { describe, expect, it } from "vitest";
import { mergeTextRuns } from "../src/components/textNode.js";
import type { TextPrimitive } from "../src/export/types.js";

const light = { family: "Manrope", weight: 300, italic: false };
const bold = { family: "Manrope", weight: 700, italic: false };
const run = (text: string, x: number, width: number, extra: Partial<TextPrimitive> = {}): TextPrimitive => ({
  kind: "text",
  text,
  x,
  baseline: 20,
  fontSize: 2.26,
  font: light,
  fill: "label",
  width,
  ...extra,
});

describe("mergeTextRuns", () => {
  it("joins pieces a framework split into nodes, restoring the word space a dropped node held", () => {
    // "INGREDIENTE" ":" " " "Zahăr, unt de cacao," — the whitespace node never becomes a run.
    const merged = mergeTextRuns([run("INGREDIENTE", 4, 14), run(":", 18, 0.6), run("Zahăr, unt de cacao,", 19.2, 22)]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.text).toBe("INGREDIENTE: Zahăr, unt de cacao,");
    expect(merged[0]!.x).toBe(4);
    expect(merged[0]!.width).toBeCloseTo(19.2 + 22 - 4, 6);
  });

  it("keeps a style change as its own run", () => {
    const merged = mergeTextRuns([run("Zahăr, unt de cacao,", 4, 22), run("lapte", 26.6, 6, { font: bold }), run("praf", 33.2, 5)]);
    expect(merged.map((r) => r.text)).toEqual(["Zahăr, unt de cacao,", "lapte", "praf"]);
  });

  it("keeps lines, columns and differently tracked text apart", () => {
    const merged = mergeTextRuns([
      run("Lot:", 4, 5),
      run("A se consuma", 4, 15, { baseline: 22.7 }), // next line
      run("Per 100g", 50, 9, { baseline: 22.7 }), // far across the line: a column
      run("CODE", 59.5, 6, { baseline: 22.7, letterSpacing: 0.3 }),
    ]);
    expect(merged.map((r) => r.text)).toEqual(["Lot:", "A se consuma", "Per 100g", "CODE"]);
  });
});
