import { describe, expect, it } from "vitest";
import { mergeTextRuns } from "../src/components/textNode.js";
import { diffDisplayLists, writePDF, type ArtboardSpec, type InkMap, type Primitive } from "../src/core.js";
import type { TextPrimitive } from "../src/export/types.js";
import { inks } from "./fixtures.js";
import { pageContent } from "./helpers/pdf.js";

const spec: ArtboardSpec = { id: "label", trim: [120, 80], bleed: 3, safe: 4 };

const run = (text: string, x: number, width: number, extra: Partial<TextPrimitive> = {}): TextPrimitive => ({
  kind: "text",
  text,
  x,
  baseline: 10,
  fontSize: 2,
  font: { family: "Inter", weight: 400, italic: false },
  fill: "black",
  width,
  ...extra,
});

describe("mergeTextRuns", () => {
  it("joins adjoining text nodes and restores a dropped word space", () => {
    const [merged, ...rest] = mergeTextRuns([run("INGREDIENTE", 0, 10), run(":", 10, 0.5), run("Zahăr,", 11, 5)]);
    expect(rest).toEqual([]);
    expect(merged).toMatchObject({ text: "INGREDIENTE: Zahăr,", x: 0, width: 16 });
  });

  it("keeps columns, lines and style changes apart", () => {
    const apart = [
      run("Fat", 0, 5),
      run("12 g", 20, 5),
      run("next line", 25, 5, { baseline: 13 }),
      run("bold", 30, 5, { baseline: 13, font: { family: "Inter", weight: 700, italic: false } }),
      run("tracked", 35, 5, { baseline: 13, letterSpacing: 0.1 }),
    ];
    expect(mergeTextRuns(apart)).toEqual(apart);
  });
});

describe("letter-spacing", () => {
  const spaced: Primitive[] = [run("TRACKED", 6, 20, { letterSpacing: 0.5 }), run("plain", 6, 6, { baseline: 20 })];
  const tc = (content: string) => [...content.matchAll(/^(\S+) Tc$/gm)].map((m) => Number(m[1]));

  it("is written as character spacing inside q/Q in print output", async () => {
    const { content } = await pageContent((await writePDF({ spec, inks, primitives: spaced }, { marks: false })).bytes);
    expect(tc(content)).toEqual([expect.closeTo(0.5 * (72 / 25.4), 4)]);
  });

  it("is reset after the run in editable output, which has no q/Q", async () => {
    const { content } = await pageContent((await writePDF({ spec, inks, primitives: spaced }, { marks: false, editable: true })).bytes);
    expect(tc(content)).toEqual([expect.closeTo(0.5 * (72 / 25.4), 4), 0]);
  });

  it("is reset after a spot-colour run too", async () => {
    const spot: InkMap = { ...inks, pms: { type: "spot", separation: "PANTONE 485 C", cmyk: [0, 95, 100, 0], preview: "#da291c" } };
    const primitives = [run("TRACKED", 6, 20, { letterSpacing: 0.5, fill: "pms" }), run("plain", 6, 6, { baseline: 20 })];
    const { content } = await pageContent((await writePDF({ spec, inks: spot, primitives }, { marks: false, editable: true, colorMode: "cmyk" })).bytes);
    expect(tc(content)).toEqual([expect.closeTo(0.5 * (72 / 25.4), 4), 0]);
  });

  it("counts as a change when comparing versions", () => {
    expect(diffDisplayLists([run("A", 0, 5)], [run("A", 0, 5)])).toHaveLength(0);
    expect(diffDisplayLists([run("A", 0, 5)], [run("A", 0, 5, { letterSpacing: 0.2 })]).length).toBeGreaterThan(0);
  });
});
