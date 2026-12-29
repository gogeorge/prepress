import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { checkOutputProfile, PdfxError, writePDF, type ArtboardSpec, type Primitive } from "../src/core.js";
import { inks } from "./fixtures.js";
import { decodeStream } from "./helpers/pdf.js";

/** Minimal ICC header: enough for the checks; the writer embeds the bytes as they are. */
function icc(deviceClass = "prtr", space = "CMYK"): Uint8Array {
  const b = new Uint8Array(132);
  const put = (at: number, s: string) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  new DataView(b.buffer).setUint32(0, 132);
  put(12, deviceClass);
  put(16, space);
  put(20, "Lab ");
  put(36, "acsp");
  return b;
}

const inter = new Uint8Array(readFileSync(new URL("../examples/next-app/public/fonts/inter-latin-400-normal.woff", import.meta.url)));
const fonts = [{ family: "Inter", weight: 400, src: inter }];
const spec: ArtboardSpec = { id: "label", trim: [60, 40], bleed: 3, safe: 3 };
const prims: Primitive[] = [
  { kind: "rect", x: -3, y: -3, width: 66, height: 46, fill: "brand" },
  { kind: "text", text: "PDF/X", x: 4, baseline: 10, fontSize: 4, font: { family: "Inter", weight: 400, italic: false }, fill: "black", width: 12 },
];
const pdfx = { outputIntent: { profile: icc(), identifier: "FOGRA51", condition: "PSO Coated v3" } };

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("output profile check", () => {
  it("accepts CMYK output profiles only", () => {
    expect(checkOutputProfile(icc())).toBeNull();
    expect(checkOutputProfile(icc("mntr", "RGB "))).toMatch(/not CMYK/);
    expect(checkOutputProfile(icc("scnr"))).toMatch(/device class/);
    expect(checkOutputProfile(new Uint8Array(200))).toMatch(/not an ICC/);
  });
});

describe("PDF/X-4 export", () => {
  it("writes version 1.6, the output intent, XMP, Trapped and a document ID", async () => {
    const res = await writePDF({ spec, inks, primitives: prims }, { fonts, pdfx, marks: false });
    expect(Buffer.from(res.bytes.subarray(0, 8)).toString("latin1")).toBe("%PDF-1.6");
    const pdf = await PDFDocument.load(res.bytes, { updateMetadata: false });
    const intents = String(pdf.catalog.lookup(PDFName.of("OutputIntents")));
    expect(intents).toContain("/S /GTS_PDFX");
    expect(intents).toContain("(FOGRA51)");
    expect(intents).toContain("/DestOutputProfile");
    const xmp = decodeStream(pdf.catalog.lookup(PDFName.of("Metadata")) as PDFRawStream);
    expect(xmp).toContain("<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>");
    expect(xmp).toContain("<xmp:CreateDate>2026-01-01T00:00:00Z</xmp:CreateDate>");
    expect(xmp).toContain('<rdf:li xml:lang="x-default">label</rdf:li>');
    const info = pdf.context.lookup(pdf.context.trailerInfo.Info, PDFDict);
    expect(String(info.get(PDFName.of("Trapped")))).toBe("/False");
    const id = String(pdf.context.trailerInfo.ID);
    expect(xmp).toContain(`uuid:`);
    expect(id.replace(/[^0-9A-F]/gi, "").slice(0, 32).toLowerCase()).toBe(/uuid:([0-9a-f-]+)/.exec(xmp)![1]!.replace(/-/g, ""));
    // No embedded files in PDF/X-4; the ink map stays in the Info dictionary.
    expect(String(pdf.catalog.lookup(PDFName.of("Names")) ?? "")).not.toContain("EmbeddedFiles");
    expect(String(info.get(PDFName.of("PrepressInks")))).toContain("brand");
  });

  it("uses CMYK by default and rejects RGB output", async () => {
    await expect(writePDF({ spec, inks, primitives: prims }, { fonts, pdfx, colorMode: "rgb" })).rejects.toBeInstanceOf(PdfxError);
    const raw: Primitive[] = [...prims, { kind: "rect", x: 0, y: 0, width: 1, height: 1, fill: "#123456" }];
    await expect(writePDF({ spec, inks, primitives: raw }, { fonts, pdfx })).rejects.toThrow(/"#123456" are written as RGB/);
  });

  it("rejects unembedded standard fonts and invalid profiles", async () => {
    const std: Primitive[] = [{ ...(prims[1] as Extract<Primitive, { kind: "text" }>), font: { family: "Helvetica", weight: 400, italic: false } }];
    await expect(writePDF({ spec, inks, primitives: std }, { pdfx })).rejects.toThrow(/not embedded/);
    await expect(writePDF({ spec, inks, primitives: prims }, { fonts, pdfx: { outputIntent: { profile: icc("mntr"), identifier: "x" } } })).rejects.toThrow(/device class/);
  });

  it("is deterministic for the same input and time", async () => {
    const a = await writePDF({ spec, inks, primitives: prims }, { fonts, pdfx });
    const b = await writePDF({ spec, inks, primitives: prims }, { fonts, pdfx });
    expect(Buffer.compare(Buffer.from(a.bytes), Buffer.from(b.bytes))).toBe(0);
  });
});
