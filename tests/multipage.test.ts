import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { PreflightError, writePDF, type ArtboardSpec, type ExportSource, type Issue, type Primitive } from "../src/core.js";
import { exportPDF } from "../src/index.js";
import { inks } from "./fixtures.js";
import { pageContent } from "./helpers/pdf.js";

const MM = 72 / 25.4;
const front: ArtboardSpec = { id: "front", trim: [120, 80], bleed: 3, safe: 4 };
const back: ArtboardSpec = { id: "back", trim: [60, 40], bleed: 2, safe: 3 };
const label = (text: string): Primitive[] => [
  { kind: "rect", x: 0, y: 0, width: 20, height: 10, fill: "brand" },
  { kind: "text", text, x: 2, baseline: 8, fontSize: 3, font: { family: "sans-serif", weight: 400, italic: false }, fill: "black", width: 10 },
];

describe("multi-page export", () => {
  it("writes one page per artboard with its own boxes", async () => {
    const res = await writePDF([
      { spec: front, inks, primitives: label("Front") },
      { spec: back, inks, primitives: label("Back") },
    ]);
    expect(res.pages).toEqual([
      { artboard: "front", pageSizeMm: [140, 100] },
      { artboard: "back", pageSizeMm: [78, 58] },
    ]);
    expect(res.pageSizeMm).toEqual([140, 100]);
    const pdf = await PDFDocument.load(res.bytes, { updateMetadata: false });
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(1).getTrimBox().width).toBeCloseTo(60 * MM, 1);
    expect(pdf.getPage(1).getBleedBox().width).toBeCloseTo(64 * MM, 1);
    expect(pdf.getTitle()).toBe("front");
    expect((await pageContent(res.bytes, 1)).content).toContain("Tj");
  });

  it("shares fonts and separations between pages", async () => {
    const spot = { ...inks, pms: { type: "spot" as const, separation: "PANTONE 485 C", cmyk: [0, 95, 100, 0] as const, preview: "#da291c" } };
    const prims = (t: string): Primitive[] => [...label(t), { kind: "rect", x: 0, y: 20, width: 5, height: 5, fill: "pms" }];
    const res = await writePDF(
      [
        { spec: front, inks: spot, primitives: prims("A") },
        { spec: back, inks: spot, primitives: prims("B") },
      ],
      { colorMode: "cmyk" },
    );
    const pdf = await PDFDocument.load(res.bytes, { updateMetadata: false });
    const objects = pdf.context.enumerateIndirectObjects().map(([, o]) => String(o));
    expect(objects.filter((o) => o.includes("/Separation /PANTONE#20485#20C"))).toHaveLength(1);
    expect(objects.filter((o) => o.includes("/Type /Font"))).toHaveLength(1);
    for (const i of [0, 1]) {
      const cs = pdf.getPage(i).node.Resources()!.lookup(PDFName.of("ColorSpace"));
      expect(String(cs)).toContain("CS");
    }
  });

  it("works in editable mode, with a marks group on every page", async () => {
    const res = await writePDF([{ spec: front, inks, primitives: label("A") }, { spec: back, inks, primitives: label("B") }], { editable: true });
    for (const i of [0, 1]) expect(Object.keys((await pageContent(res.bytes, i)).xobjects)).toHaveLength(1);
  });
});

describe("exportPDF with several artboards", () => {
  const source = (spec: ArtboardSpec, issues: Issue[] = []): ExportSource => ({
    spec,
    inks,
    flush: async () => ({ issues }),
    paint: () => label(spec.id),
  });

  it("exports every artboard and collects their issues", async () => {
    const warn: Issue = { level: "warn", rule: "x", node: "n", message: "m", artboard: "back" };
    const res = await exportPDF([source(front), { current: source(back, [warn]) }]);
    expect(res.pages.map((p) => p.artboard)).toEqual(["front", "back"]);
    expect(res.issues).toEqual([warn]);
  });

  it("refuses when any artboard has blocking issues", async () => {
    const err: Issue = { level: "error", rule: "x", node: "n", message: "m", artboard: "back" };
    await expect(exportPDF([source(front), source(back, [err])])).rejects.toBeInstanceOf(PreflightError);
    await expect(exportPDF([source(front), { current: null }])).rejects.toThrow(/not attached/);
  });
});
