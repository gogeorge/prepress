import { PDFDocument } from "pdf-lib";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { changeAnnotations, diffDisplayLists, formatReport, PdfxError, preflightReport, writePDF, type Issue, type Primitive } from "../src/core.js";
import { Artboard } from "../src/index.js";
import { inks } from "./fixtures.js";
import { pageContent } from "./helpers/pdf.js";

const issues: Issue[] = [
  { level: "warn", rule: "bleed", node: "front", message: "Background stops short", artboard: "a" },
  { level: "error", rule: "eu1169.xHeight", node: "back/MandatoryText[name]", message: "x-height 1.08 mm is below the 1.2 mm minimum (largest surface ≥ 80 cm²).", artboard: "a", fix: { description: "Set size to 6.9 pt", prop: "size", value: 6.9 } },
];

describe("preflightReport", () => {
  it("counts issues by level, rule and artboard, errors first", () => {
    const r = preflightReport(issues, { title: "Hazelnut spread", date: new Date("2026-01-01T00:00:00Z") });
    expect(r).toMatchObject({ ok: false, counts: { errors: 1, warnings: 1 }, generatedAt: "2026-01-01T00:00:00.000Z", title: "Hazelnut spread" });
    expect(r.byRule["bleed"]).toEqual({ errors: 0, warnings: 1 });
    expect(r.byArtboard["a"]).toEqual({ errors: 1, warnings: 1 });
    expect(r.issues[0]!.level).toBe("error");
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    expect(preflightReport([]).ok).toBe(true);
  });

  it("formats as text and Markdown", () => {
    const r = preflightReport(issues);
    expect(formatReport(r)).toMatch(/FAILED: 1 error, 1 warning/);
    const md = formatReport(r, "markdown");
    expect(md).toContain("| error | `eu1169.xHeight` | a › back/MandatoryText[name] |");
    expect(md).toContain("_Fix: Set size to 6.9 pt_");
  });

  it("appends report pages to the PDF, with characters the standard font lacks replaced", async () => {
    const spec = { id: "a", trim: [60, 40] as const, bleed: 3, safe: 3 };
    const many = Array.from({ length: 60 }, (_, i) => ({ ...issues[1]!, node: `n${i}` }));
    const res = await writePDF({ spec, inks, primitives: [], issues: many }, { report: { title: "Job 42" } });
    const pdf = await PDFDocument.load(res.bytes, { updateMetadata: false });
    expect(pdf.getPageCount()).toBeGreaterThan(2); // artwork + several report pages
    expect(pdf.getPage(1).getWidth()).toBeCloseTo(595.28, 1);
    const hex = (t: string) => Buffer.from(t, "latin1").toString("hex").toUpperCase();
    const content = (await pageContent(res.bytes, 1)).content;
    expect(content).toContain(hex("Preflight report: Job 42"));
    expect(content).toContain(hex("surface >= 80")); // "≥" is not in WinAnsi
    await expect(writePDF({ spec, inks, primitives: [] }, { report: true, pdfx: { outputIntent: { profile: new Uint8Array(), identifier: "x" } } })).rejects.toBeInstanceOf(PdfxError);
  });
});

describe("diffDisplayLists", () => {
  const font = { family: "Inter", weight: 400, italic: false };
  const before: Primitive[] = [
    { kind: "rect", x: 0, y: 0, width: 50, height: 20, fill: "brand" },
    { kind: "text", text: "Hazelnut spread", x: 4, baseline: 10, fontSize: 4, font, fill: "black", width: 30 },
    { kind: "text", text: "400 g", x: 4, baseline: 18, fontSize: 4, font, fill: "black", width: 10 },
    { kind: "line", x1: 0, y1: 25, x2: 50, y2: 25, strokeWidth: 0.2, stroke: "black" },
  ];

  it("finds nothing when only the order changed or within tolerance", () => {
    const shuffled = [before[3]!, before[0]!, { ...(before[1] as Extract<Primitive, { kind: "text" }>), x: 4.01 }, before[2]!];
    expect(diffDisplayLists(before, shuffled)).toEqual([]);
  });

  it("reports changed text, moved, added and removed primitives", () => {
    const after: Primitive[] = [
      { ...(before[0] as Extract<Primitive, { kind: "rect" }>), x: 2 },
      { ...(before[1] as Extract<Primitive, { kind: "text" }>) },
      { ...(before[2] as Extract<Primitive, { kind: "text" }>), text: "350 g" },
      { kind: "circle", cx: 40, cy: 30, r: 3, stroke: "black", strokeWidth: 0.2 },
    ];
    const changes = diffDisplayLists(before, after);
    expect(changes.map((c) => [c.type, c.kind])).toEqual([
      ["moved", "rect"],
      ["changed", "text"],
      ["added", "circle"],
      ["removed", "line"],
    ]);
    expect(changes[1]!.description).toBe('Text changed from "400 g" to "350 g".');
    expect(changes[0]!.description).toContain("2.00 mm");
    expect(changeAnnotations(changes).map((a) => a.color)).toEqual(["#0090ff", "#f5a623", "#30a46c", "#e5484d"]);
  });

  it("draws annotations on the artboard", () => {
    const html = renderToString(<Artboard trim={[50, 40]} guides={false} annotations={[{ bbox: { x: 1, y: 2, width: 3, height: 4 }, color: "#30a46c", label: "added" }]} />);
    expect(html).toContain("data-prepress-annotation");
    expect(html).toContain("<title>added</title>");
  });
});
