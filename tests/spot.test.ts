import { PDFDict, PDFName, PDFRef } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  applyColorPass,
  arrangeLayers,
  cmykColorPass,
  createCmykColorPass,
  inkLimitRule,
  rgbColorPass,
  specialInksRule,
  validateInks,
  writePDF,
  type ArtboardSpec,
  type DielineNode,
  type InkMap,
  type Primitive,
} from "../src/core.js";
import { doc, panel, text } from "./fixtures.js";
import { pageContent, separations } from "./helpers/pdf.js";

const inks: InkMap = {
  black: { cmyk: [0, 0, 0, 100], preview: "#000000", overprint: true },
  pms: { type: "spot", separation: "PANTONE 485 C", cmyk: [0, 95, 100, 0], preview: "#da291c" },
  white: { type: "spot", separation: "White", cmyk: [0, 0, 0, 0], preview: "#ffffff" },
  dieline: { type: "spot", separation: "CutContour", cmyk: [0, 100, 0, 0], preview: "#ff00ff", technical: true, overprint: true },
};

const spec: ArtboardSpec = { id: "label", trim: [60, 40], bleed: 3, safe: 3 };
const square = [
  { op: "M" as const, x: 0, y: 0 },
  { op: "L" as const, x: 60, y: 0 },
  { op: "L" as const, x: 60, y: 40 },
  { op: "Z" as const },
];
const primitives: Primitive[] = [
  { kind: "path", segments: square, stroke: "dieline", strokeWidth: 0.1 },
  { kind: "rect", x: 0, y: 0, width: 60, height: 40, fill: "white", underprint: true },
  { kind: "rect", x: -3, y: -3, width: 66, height: 46, fill: "pms" },
  { kind: "text", text: "Spot", x: 5, baseline: 10, fontSize: 4, font: { family: "sans-serif", weight: 400, italic: false }, fill: "black", width: 8 },
];

describe("spot inks", () => {
  it("validates separation names", () => {
    expect(validateInks(inks)).toEqual([]);
    expect(validateInks({ a: { type: "spot", separation: "Black", cmyk: [0, 0, 0, 100], preview: "#000" } })[0]).toMatch(/reserved/);
    expect(
      validateInks({
        a: { type: "spot", separation: "X", cmyk: [0, 0, 0, 0], preview: "#fff" },
        b: { type: "spot", separation: "X", cmyk: [0, 0, 0, 0], preview: "#fff" },
      })[0],
    ).toMatch(/share/);
  });

  it("maps spots to separations, registration to /All, and keeps overprint", () => {
    expect(cmykColorPass.resolve("pms", inks)).toEqual({ space: "separation", name: "PANTONE 485 C", tint: 1, alternate: [0, 0.95, 1, 0] });
    expect(cmykColorPass.resolve("registration", inks)).toMatchObject({ space: "separation", name: "All" });
    expect(cmykColorPass.resolve("black", inks)).toMatchObject({ space: "cmyk", overprint: true });
    expect(createCmykColorPass({ spots: "process" }).resolve("pms", inks)).toMatchObject({ space: "cmyk", m: 0.95 });
    expect(rgbColorPass.resolve("pms", inks)).toMatchObject({ space: "rgb" });
  });

  it("lifts underprint and technical inks to the top, overprinting, only for separations", () => {
    const sep = arrangeLayers(applyColorPass(primitives, cmykColorPass, inks, []), inks);
    expect(sep.map((p) => p.kind + ":" + ("fill" in p ? p.fill : p.stroke))).toEqual(["rect:pms", "text:black", "path:dieline", "rect:white"]);
    expect(sep.slice(2).every((p) => p.color.overprint)).toBe(true);
    const rgb = arrangeLayers(applyColorPass(primitives, rgbColorPass, inks, []), inks);
    expect(rgb.map((p) => p.kind)).toEqual(["path", "rect", "rect", "text"]);
  });
});

describe("writePDF with separations", () => {
  it("writes Separation colour spaces, overprint states and die line paths", async () => {
    const res = await writePDF({ spec, inks, primitives }, { colorMode: "cmyk" });
    const { pdf, page, content } = await pageContent(res.bytes);
    const resources = page.node.Resources()!;
    const seps = Object.values(separations(pdf, resources)).sort();
    expect(seps).toEqual(["All", "CutContour", "PANTONE 485 C", "White"]);
    // Overprint graphics state.
    const gs = resources.lookup(PDFName.of("ExtGState"), PDFDict);
    const states = gs.entries().map(([, ref]) => pdf.context.lookup(ref as PDFRef, PDFDict));
    expect(states.some((s) => String(s.get(PDFName.of("OP"))) === "true")).toBe(true);
    // Fills and strokes in separations, the die line stroked, tint 1.
    expect(content).toMatch(/\/CS\d cs\s+1 scn/);
    expect(content).toMatch(/\/CS\d CS\s+1 SCN/);
    expect(content).toMatch(/\sh\s+S\s/); // the closed die line path, stroked
    expect(content).toMatch(/\/GS\d gs/);
    expect(res.warnings.join(" ")).not.toMatch(/Technical inks/);
    expect(Object.keys(res.inks)).toEqual(expect.arrayContaining(["pms", "white", "dieline"]));
  });

  it("converts spots to process on request and warns about die lines printing", async () => {
    const res = await writePDF({ spec, inks, primitives }, { colorMode: "cmyk", spotsAsProcess: true, marks: false });
    const { pdf, page } = await pageContent(res.bytes);
    expect(Object.keys(separations(pdf, page.node.Resources()))).toEqual([]);
    expect(res.warnings.join(" ")).toMatch(/Technical inks/);
  });

  it("puts /All registration marks in the editable marks group with their own resources", async () => {
    const res = await writePDF({ spec, inks, primitives: [] }, { colorMode: "cmyk", editable: true });
    const { pdf, page, xobjects } = await pageContent(res.bytes);
    expect(Object.values(xobjects)[0]).toMatch(/\/CS0 CS\s+1 SCN/);
    const xo = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    const form = pdf.context.lookup(xo.entries()[0]![1] as PDFRef) as unknown as { dict: PDFDict };
    expect(Object.values(separations(pdf, form.dict.lookup(PDFName.of("Resources"), PDFDict)))).toEqual(["All"]);
  });
});

describe("ink rules with spot inks", () => {
  const dieline = (over: Partial<DielineNode> = {}): DielineNode => ({
    id: "Dieline",
    kind: "dieline",
    component: "Dieline",
    paths: 3,
    bbox: { x: 0, y: 0, width: 60, height: 40 },
    inks: ["dieline"],
    ...over,
  });

  it("does not count technical inks towards maxInks", () => {
    const d = doc([text({ inks: ["black"] }), dieline()], { inks, maxInks: 1 });
    expect(inkLimitRule.check(d)).toEqual([]);
  });

  it("checks die line and underprint inks", () => {
    const r = { x: 0, y: 0, width: 60, height: 40 };
    expect(specialInksRule.check(doc([dieline(), panel({ underprint: { ink: "white", rect: r } })], { inks }))).toEqual([]);
    const bad = specialInksRule.check(
      doc([dieline({ inks: ["black"] }), dieline({ id: "d2", inks: ["pms"] }), panel({ underprint: { ink: "black", rect: r } }), text({ inks: ["dieline"] })], { inks }),
    );
    expect(bad.map((i) => i.level)).toEqual(["error", "warn", "warn", "error"]);
    expect(specialInksRule.check(doc([dieline({ error: "HTTP 404" })], { inks }))[0]!.message).toContain("404");
  });
});
