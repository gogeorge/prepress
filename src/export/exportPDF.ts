/**
 * Export pipeline: render -> marks -> colour pass -> write.
 *
 * `exportPDF` runs the render stage from a mounted Artboard. `writePDF` runs
 * the remaining stages from a display list and works without a DOM.
 */
import { isTechnical, PAPER, REGISTRATION, resolveInk, type Ink, type InkMap } from "../inks/index.js";
import { atLeast, PreflightError } from "../preflight/engine.js";
import type { ArtboardSpec, Issue, Level } from "../preflight/types.js";
import { registerFont, type FontSource, type LoadedFont } from "../measure/fonts.js";
import { applyColorPass, arrangeLayers, cmykColorPass, createCmykColorPass, primitiveInk, rgbColorPass, type ColorPass } from "./color.js";
import { buildMarks, resolveMarks, type MarksOptions } from "./marks.js";
import type { Primitive } from "./types.js";
import { preflightReport, reportLines } from "../review/report.js";
import { PdfxError, resolveOutputIntent, type PdfxOptions } from "./pdfx.js";
import { writePdf, type PageInput, type WriteInput } from "./writer.js";

/** What `exportPDF` needs from an Artboard: its ref handle satisfies this. */
export interface ExportSource {
  readonly spec: ArtboardSpec;
  readonly inks: InkMap;
  flush(): Promise<{ issues: Issue[] }>;
  paint(): Primitive[];
}

export interface WritePDFOptions {
  /** Crop and registration marks. `false` for none (page = trim + bleed). Default true. */
  marks?: boolean | MarksOptions;
  /**
   * "rgb" (ink previews, default) or "cmyk": DeviceCMYK from the ink builds,
   * spot inks as Separation colour spaces, overprint honoured.
   */
  colorMode?: "rgb" | "cmyk";
  /** With `colorMode: "cmyk"`, convert spot inks to their CMYK builds instead of separate plates. Default false. */
  spotsAsProcess?: boolean;
  /** Custom colour pass; overrides `colorMode`. */
  colorPass?: ColorPass;
  /** Fonts to embed in addition to those registered with `registerFont`. */
  fonts?: FontSource[];
  /** PDF document title. Default: the artboard id. */
  title?: string;
  /**
   * PDF for editing in Adobe Illustrator: no clip group around the artwork,
   * text at 100% horizontal scale in its real font name, crop and registration
   * marks in one group of their own. Text is drawn at its natural width, so
   * lines can be slightly longer or shorter than on screen. Default false.
   */
  editable?: boolean;
  /**
   * Write a PDF/X-4 file for a characterised printing condition. Requires
   * CMYK output (the default when this is set), every font embedded and no
   * raw RGB colours; otherwise the export rejects with a `PdfxError`. The
   * ink map is kept in the Info dictionary but not attached as a file.
   */
  pdfx?: PdfxOptions;
  /**
   * Append preflight report pages (A4, after the artwork) listing the issues
   * passed with the display lists. For proofs and approval; not allowed with
   * `pdfx`, since the report uses unembedded standard fonts.
   */
  report?: boolean | { title?: string };
}

export interface ExportPDFOptions extends WritePDFOptions {
  /** Reject when preflight has issues at or above this level. "never" always exports. Default "error". */
  failOn?: Level | "never";
}

export interface ExportResult {
  /** The PDF file. */
  bytes: Uint8Array;
  /** The PDF as a Blob, where Blob is available. */
  blob: Blob | undefined;
  /** Ink-to-CMYK map for the inks the artwork uses (paper excluded) (also embedded in the PDF as prepress-inks.json). */
  inks: Record<string, Ink>;
  /** Preflight issues at the time of export, from every artboard. */
  issues: Issue[];
  /** Non-fatal export problems, such as font substitutions. */
  warnings: string[];
  /** Size [width, height] in mm (trim + bleed + mark area) of the first page. */
  pageSizeMm: [number, number];
  /** One entry per page, in order: the artboard it shows and its size in mm. */
  pages: Array<{ artboard: string; pageSizeMm: [number, number] }>;
}

/** One artboard's display list, as `writePDF` takes it. */
export interface WritePDFPage {
  spec: ArtboardSpec;
  inks: InkMap;
  primitives: readonly Primitive[];
  issues?: Issue[];
}

/**
 * Runs the marks, colour and write stages on one display list, or several
 * (one page each). Works in Node.
 */
export async function writePDF(input: WritePDFPage | readonly WritePDFPage[], options: WritePDFOptions = {}): Promise<ExportResult> {
  const inputs: readonly WritePDFPage[] = Array.isArray(input) ? input : [input as WritePDFPage];
  if (!inputs.length) throw new Error("writePDF: nothing to export");
  const warnings: string[] = [];
  if (options.pdfx && options.report) throw new PdfxError(["report pages cannot be added to a PDF/X file; export the report separately"]);
  const colorMode = options.colorMode ?? (options.pdfx ? "cmyk" : "rgb");
  if (options.pdfx && colorMode !== "cmyk" && !options.colorPass) throw new PdfxError([`colorMode "${colorMode}" writes RGB; PDF/X-4 output needs colorMode "cmyk"`]);
  const pass =
    options.colorPass ??
    (colorMode === "cmyk" ? (options.spotsAsProcess ? createCmykColorPass({ spots: "process" }) : cmykColorPass) : rgbColorPass);

  const used: Record<string, Ink> = {};
  let technicalWarned = false;
  const pages: PageInput[] = inputs.map(({ spec, inks, primitives }) => {
    // Marks
    const marks = resolveMarks(spec, options.marks);
    const markPrims = buildMarks(spec, marks);
    // Colour pass
    const artwork = arrangeLayers(applyColorPass(primitives, pass, inks, warnings), inks);
    if (!technicalWarned && artwork.some((p) => p.color.space !== "separation" && isTechnical(resolveInk(primitiveInk(p), inks)))) {
      technicalWarned = true;
      warnings.push(
        `Technical inks (die lines) are drawn as ${pass.name === "rgb" ? "RGB" : "process colour"} and will print with the artwork; export with colorMode "cmyk" (without spotsAsProcess) to keep them on their own separation.`,
      );
    }
    const markPrimitives = applyColorPass(markPrims, pass, inks, warnings);
    for (const p of primitives) {
      const name = primitiveInk(p);
      const ink = name !== REGISTRATION && name !== PAPER ? resolveInk(name, inks) : undefined;
      if (ink) used[name] = ink;
    }
    return { spec, marks, artwork, markPrimitives };
  });
  if (options.pdfx) {
    const rgb = new Set(pages.flatMap((p) => [...p.artwork, ...p.markPrimitives]).filter((p) => p.color.space === "rgb").map(primitiveInk));
    if (rgb.size) throw new PdfxError([`colours ${[...rgb].map((c) => `"${c}"`).join(", ")} are written as RGB; use declared inks`]);
  }

  // Write
  const fonts: LoadedFont[] = options.fonts ? await Promise.all(options.fonts.map(registerFont)) : [];
  const inkJson = JSON.stringify({ colorMode: pass.name, inks: used }, null, 2);
  const writeInput: WriteInput = {
    pages,
    fonts,
    info: { PrepressInks: JSON.stringify(used), PrepressColorMode: pass.name },
    // PDF/X-4 does not allow embedded files; the ink map stays in the Info dictionary.
    attachments: options.pdfx
      ? []
      : [{ name: "prepress-inks.json", data: new TextEncoder().encode(inkJson), mimeType: "application/json", description: "Ink to CMYK map" }],
  };
  if (options.pdfx) writeInput.pdfx = { outputIntent: await resolveOutputIntent(options.pdfx.outputIntent) };
  if (options.report) {
    const title = typeof options.report === "object" ? options.report.title : undefined;
    writeInput.report = reportLines(preflightReport(inputs.flatMap((i) => i.issues ?? []), title !== undefined ? { title } : {}));
  }
  if (options.title !== undefined) writeInput.title = options.title;
  if (options.editable) writeInput.editable = true;
  const bytes = await writePdf(writeInput, warnings);

  const sizes = pages.map((p) => ({
    artboard: p.spec.id,
    pageSizeMm: [p.spec.trim[0] + 2 * p.marks.margin, p.spec.trim[1] + 2 * p.marks.margin] as [number, number],
  }));
  return {
    bytes,
    blob: typeof Blob !== "undefined" ? new Blob([bytes as BlobPart], { type: "application/pdf" }) : undefined,
    inks: used,
    issues: inputs.flatMap((i) => i.issues ?? []),
    warnings,
    pageSizeMm: sizes[0]!.pageSizeMm,
    pages: sizes,
  };
}

type SourceOrRef = ExportSource | { readonly current: ExportSource | null };

/**
 * Exports one mounted Artboard, or several as one PDF with a page each. Pass
 * the Artboard's ref (or its handle), or an array of them.
 * Rejects with a `PreflightError` when preflight has issues at or above `failOn`.
 */
export async function exportPDF(source: SourceOrRef | readonly SourceOrRef[], options: ExportPDFOptions = {}): Promise<ExportResult> {
  const list = Array.isArray(source) ? (source as readonly SourceOrRef[]) : [source as SourceOrRef];
  const handles = list.map((s) => {
    const handle = "current" in s ? s.current : s;
    if (!handle) throw new Error("exportPDF: an Artboard ref is not attached; is the Artboard mounted?");
    return handle;
  });
  if (!handles.length) throw new Error("exportPDF: nothing to export");

  const flushed = await Promise.all(handles.map((h) => h.flush()));
  const issues = flushed.flatMap((f) => f.issues);
  const failOn = options.failOn ?? "error";
  if (failOn !== "never") {
    const blocking = issues.filter((i) => atLeast(i.level, failOn));
    if (blocking.length) throw new PreflightError(blocking, failOn);
  }

  // Render
  return writePDF(
    handles.map((h, i) => ({ spec: h.spec, inks: h.inks, primitives: h.paint(), issues: flushed[i]!.issues })),
    options,
  );
}

/** Saves an export result as a file download (browser only). */
export function downloadPDF(result: Pick<ExportResult, "bytes">, filename = "label.pdf"): void {
  const url = URL.createObjectURL(new Blob([result.bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
