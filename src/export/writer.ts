/**
 * Write stage: draws a coloured display list into a PDF with pdf-lib.
 * Runs in the browser and in Node (no DOM). pdf-lib and fontkit are loaded
 * on first use so they stay out of the main bundle.
 */
import type { PDFDict, PDFFont, PDFName, PDFOperator, PDFPage, PDFRef, Color } from "pdf-lib";
import { loadFontkit, loadedFonts, matchFont, parseFamilies, type LoadedFont } from "../measure/fonts.js";
import type { ArtboardSpec } from "../preflight/types.js";
import { MM_PER_INCH, PT_PER_INCH } from "../units/index.js";
import type { ColoredPrimitive, DeviceColor } from "./color.js";
import type { ResolvedMarks } from "./marks.js";
import { reportLines } from "../review/report.js";
import { PdfxError, pdfxXmp, stableUuid, type ResolvedOutputIntent } from "./pdfx.js";
import type { FontRef, PathSegment } from "./types.js";

const K = PT_PER_INCH / MM_PER_INCH;
/** fontkit layout features that swap in glyphs the cmap does not reach. Kerning (GPOS) stays on. */
const NO_SUBSTITUTIONS = { calt: false, liga: false, clig: false, rlig: false, rclt: false, dlig: false };
const GENERIC = new Set(["serif", "sans-serif", "monospace", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace"]);

export interface PageInput {
  spec: ArtboardSpec;
  marks: ResolvedMarks;
  /** Artwork, clipped to the bleed box. */
  artwork: ColoredPrimitive[];
  /** Printer's marks, drawn outside the clip. */
  markPrimitives: ColoredPrimitive[];
}

export interface WriteInput {
  /** One page per artboard, in order. */
  pages: PageInput[];
  /** Document title. Default: the first page's artboard id. */
  title?: string;
  /** Files to attach to the PDF (e.g. the ink map). */
  attachments?: Array<{ name: string; data: Uint8Array; mimeType: string; description: string }>;
  /** Extra Info dictionary entries. */
  info?: Record<string, string>;
  /** Fonts to embed, in addition to fonts registered with `registerFont`. */
  fonts?: LoadedFont[];
  /** Illustrator-friendly output (DECISIONS.md §11): no outer clip, unscaled text, marks in their own group, real font names. */
  editable?: boolean;
  /** Write a PDF/X-4 file for this printing condition. */
  pdfx?: { outputIntent: ResolvedOutputIntent };
  /** Append A4 report pages with these lines (see `reportLines`). */
  report?: ReportLine[];
}

type ReportLine = ReturnType<typeof reportLines>[number];

/** Text runs whose natural width differs from the measured width by more than this fraction get a warning in editable mode. */
const WIDTH_TOLERANCE = 0.03;

/**
 * A six-letter subset tag (PDF 32000 §9.6.4) derived from the font name, so
 * output is deterministic. Illustrator strips the tag when matching fonts.
 */
export function subsetTag(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619) >>> 0;
  let tag = "";
  for (let i = 0; i < 6; i++, h = Math.floor(h / 26)) tag += String.fromCharCode(65 + (h % 26));
  return tag;
}

type StandardName =
  | "Helvetica" | "Helvetica-Bold" | "Helvetica-Oblique" | "Helvetica-BoldOblique"
  | "Times-Roman" | "Times-Bold" | "Times-Italic" | "Times-BoldItalic"
  | "Courier" | "Courier-Bold" | "Courier-Oblique" | "Courier-BoldOblique";

/** True for WOFF ("wOFF") files. */
export function isWoff(bytes: Uint8Array): boolean {
  return bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x46;
}

/**
 * True for WOFF2 ("wOF2") files. @pdf-lib/fontkit reads their metrics but
 * fails while subsetting composite glyphs, and unsubsetted WOFF2 is not valid
 * inside a PDF, so WOFF2 is never embedded.
 */
export function isWoff2(bytes: Uint8Array): boolean {
  return bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32;
}

/** Picks the closest PDF standard font for a CSS font stack. */
export function standardFontFor(font: FontRef): StandardName {
  const fams = parseFamilies(font.family);
  const bold = font.weight >= 600;
  const it = font.italic;
  const mono = fams.some((f) => /mono|courier|ocr/.test(f));
  const serif = !mono && fams.some((f) => f === "serif" || /times|georgia|garamond|serif$/.test(f) && !/sans/.test(f));
  if (mono) return (bold ? (it ? "Courier-BoldOblique" : "Courier-Bold") : it ? "Courier-Oblique" : "Courier") as StandardName;
  if (serif) return (bold ? (it ? "Times-BoldItalic" : "Times-Bold") : it ? "Times-Italic" : "Times-Roman") as StandardName;
  return (bold ? (it ? "Helvetica-BoldOblique" : "Helvetica-Bold") : it ? "Helvetica-Oblique" : "Helvetica") as StandardName;
}

/** How to set a colour in a content stream, with the resources it needs registered in the right place. */
interface Paint {
  /** True when the colour cannot be expressed as a pdf-lib Color (separations) or needs a graphics state (overprint). */
  special(c: DeviceColor): boolean;
  fill(c: DeviceColor): PDFOperator[];
  stroke(c: DeviceColor): PDFOperator[];
  /** `gs` operator that turns overprint on (`true`) or back off. */
  overprint(on: boolean): PDFOperator;
}

/** Kappa for drawing a circle with four Bézier curves. */
const KAPPA = 0.5522847498;

function pathOperators(lib: typeof import("pdf-lib"), segments: readonly PathSegment[], X: (mm: number) => number, Y: (mm: number) => number): PDFOperator[] {
  const ops: PDFOperator[] = [];
  for (const s of segments) {
    if (s.op === "M") ops.push(lib.moveTo(X(s.x), Y(s.y)));
    else if (s.op === "L") ops.push(lib.lineTo(X(s.x), Y(s.y)));
    else if (s.op === "C") ops.push(lib.appendBezierCurve(X(s.x1), Y(s.y1), X(s.x2), Y(s.y2), X(s.x), Y(s.y)));
    else ops.push(lib.closePath());
  }
  return ops;
}

/** Content-stream operators for a shape primitive, matching what the page draw calls emit. */
function shapeOperators(
  lib: typeof import("pdf-lib"),
  p: ColoredPrimitive,
  X: (mm: number) => number,
  Y: (mm: number) => number,
  toColor: (c: DeviceColor) => Color,
  paint: Paint,
): PDFOperator[] {
  if (paint.special(p.color) || p.kind === "path") return specialShapeOperators(lib, p, X, Y, paint);
  const color = toColor(p.color);
  const zero = lib.degrees(0);
  switch (p.kind) {
    case "rect":
      return lib.drawRectangle({ x: X(p.x), y: Y(p.y + p.height), width: p.width * K, height: p.height * K, color, borderWidth: 0, borderColor: undefined, rotate: zero, xSkew: zero, ySkew: zero });
    case "line":
      return lib.drawLine({ start: { x: X(p.x1), y: Y(p.y1) }, end: { x: X(p.x2), y: Y(p.y2) }, thickness: p.strokeWidth * K, color });
    case "circle":
      return lib.drawEllipse({ x: X(p.cx), y: Y(p.cy), xScale: p.r * K, yScale: p.r * K, color: undefined, borderColor: color, borderWidth: p.strokeWidth * K });
    case "text":
      throw new Error("shapeOperators: text is not a shape");
  }
}

/** Shapes in a separation colour or with overprint, drawn with raw operators inside q … Q. */
function specialShapeOperators(lib: typeof import("pdf-lib"), p: ColoredPrimitive, X: (mm: number) => number, Y: (mm: number) => number, paint: Paint): PDFOperator[] {
  const ops: PDFOperator[] = [lib.pushGraphicsState()];
  if (p.color.overprint) ops.push(paint.overprint(true));
  switch (p.kind) {
    case "rect":
      ops.push(...paint.fill(p.color), lib.rectangle(X(p.x), Y(p.y + p.height), p.width * K, p.height * K), lib.fill());
      break;
    case "line":
      ops.push(...paint.stroke(p.color), lib.setLineWidth(p.strokeWidth * K), lib.moveTo(X(p.x1), Y(p.y1)), lib.lineTo(X(p.x2), Y(p.y2)), lib.stroke());
      break;
    case "circle": {
      const cx = X(p.cx), cy = Y(p.cy), r = p.r * K, k = r * KAPPA;
      ops.push(
        ...paint.stroke(p.color),
        lib.setLineWidth(p.strokeWidth * K),
        lib.moveTo(cx + r, cy),
        lib.appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
        lib.appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
        lib.appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
        lib.appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
        lib.stroke(),
      );
      break;
    }
    case "path":
      ops.push(...paint.stroke(p.color), lib.setLineWidth(p.strokeWidth * K), lib.setLineJoin(lib.LineJoinStyle.Round), ...pathOperators(lib, p.segments, X, Y), lib.stroke());
      break;
    case "text":
      throw new Error("shapeOperators: text is not a shape");
  }
  ops.push(lib.popGraphicsState());
  return ops;
}

/** Writes the PDF and returns its bytes. `warnings` collects font substitutions and similar. */
export async function writePdf(input: WriteInput, warnings: string[]): Promise<Uint8Array> {
  const lib = await import("pdf-lib");
  const { PDFDocument, rgb, cmyk, pushGraphicsState, popGraphicsState, concatTransformationMatrix, rectangle, clip, endPath, PDFName, PDFString } = lib;
  const { beginText, endText, setCharacterSpacing, setFillingColor, setFontAndSize, setTextMatrix, showText } = lib;
  const editable = input.editable === true;
  if (!input.pages.length) throw new Error("writePdf: no pages");

  // The page being drawn. Everything below that refers to these reads the current page.
  let spec!: ArtboardSpec, marks!: ResolvedMarks;
  let w = 0, h = 0, M = 0, pageW = 0, pageH = 0;
  let page!: PDFPage;
  const X = (mm: number) => (mm + M) * K;
  const Y = (mm: number) => pageH - (mm + M) * K;

  const doc = await PDFDocument.create();
  const addPage = (pg: PageInput) => {
    spec = pg.spec;
    marks = pg.marks;
    [w, h] = spec.trim;
    M = marks.margin;
    pageW = (w + 2 * M) * K;
    pageH = (h + 2 * M) * K;
    page = doc.addPage([pageW, pageH]);
    page.setMediaBox(0, 0, pageW, pageH);
    page.setBleedBox(X(-spec.bleed), Y(h + spec.bleed), (w + 2 * spec.bleed) * K, (h + 2 * spec.bleed) * K);
    page.setTrimBox(X(0), Y(h), w * K, h * K);
  };
  addPage(input.pages[0]!);

  const toColor = (c: DeviceColor): Color => {
    if (c.space === "rgb") return rgb(c.r, c.g, c.b);
    if (c.space === "cmyk") return cmyk(c.c, c.m, c.y, c.k);
    throw new Error("toColor: separations are drawn with raw operators");
  };

  // Separation colour spaces and the overprint graphics states, shared by every
  // resource dictionary that uses them.
  const { PDFOperator, PDFOperatorNames: Ops, PDFNumber } = lib;
  const separations = new Map<string, PDFRef>();
  const separationRef = (c: Extract<DeviceColor, { space: "separation" }>): PDFRef => {
    let ref = separations.get(c.name);
    if (!ref) {
      const fn = doc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [...c.alternate], N: 1 });
      ref = doc.context.register(doc.context.obj([PDFName.of("Separation"), PDFName.of(c.name), PDFName.of("DeviceCMYK"), fn]));
      separations.set(c.name, ref);
    }
    return ref;
  };
  let overprintStates: { on: PDFRef; off: PDFRef } | undefined;
  const overprintRefs = () =>
    (overprintStates ??= {
      on: doc.context.register(doc.context.obj({ Type: "ExtGState", OP: true, op: true, OPM: 1 })),
      off: doc.context.register(doc.context.obj({ Type: "ExtGState", OP: false, op: false, OPM: 0 })),
    });
  /** A Paint whose resources go into `resources` (a page's or a form's). */
  const paintFor = (resources: () => PDFDict): Paint => {
    const keys = new Map<string, PDFName>();
    const sub = (name: string): PDFDict => {
      const res = resources();
      let d = res.lookup(PDFName.of(name)) as PDFDict | undefined;
      if (!d) res.set(PDFName.of(name), (d = doc.context.obj({})));
      return d;
    };
    const key = (kind: "ColorSpace" | "ExtGState", id: string, ref: () => PDFRef): PDFName => {
      const k = `${kind}:${id}`;
      let name = keys.get(k);
      if (!name) {
        const dict = sub(kind);
        name = PDFName.of(`${kind === "ColorSpace" ? "CS" : "GS"}${[...keys.keys()].filter((x) => x.startsWith(kind)).length}`);
        dict.set(name, ref());
        keys.set(k, name);
      }
      return name;
    };
    const cs = (c: Extract<DeviceColor, { space: "separation" }>) => key("ColorSpace", c.name, () => separationRef(c));
    return {
      special: (c) => c.space === "separation" || c.overprint === true,
      fill: (c) =>
        c.space === "separation"
          ? [PDFOperator.of(Ops.NonStrokingColorspace, [cs(c)]), PDFOperator.of(Ops.NonStrokingColorN, [PDFNumber.of(c.tint)])]
          : [lib.setFillingColor(toColor(c))],
      stroke: (c) =>
        c.space === "separation"
          ? [PDFOperator.of(Ops.StrokingColorspace, [cs(c)]), PDFOperator.of(Ops.StrokingColorN, [PDFNumber.of(c.tint)])]
          : [lib.setStrokingColor(toColor(c))],
      overprint: (on) => lib.setGraphicsState(key("ExtGState", on ? "op" : "ko", () => (on ? overprintRefs().on : overprintRefs().off))),
    };
  };
  const pageResources = (): PDFDict => {
    let res = page.node.Resources();
    if (!res) page.node.set(PDFName.of("Resources"), (res = doc.context.obj({})));
    return res;
  };
  let pagePaint = paintFor(pageResources);

  // Fonts: registered font files are embedded; anything else maps to a standard font.
  const candidates = [...loadedFonts(), ...(input.fonts ?? [])];
  const fontCache = new Map<string, Promise<PDFFont>>();
  let fontkitRegistered = false;
  const woff2Warned = new Set<string>();
  // Family -> PostScript names, for the editable-mode font list.
  const fontsUsed = new Map<string, Set<string>>();
  const usedFonts = (family: string) => {
    let names = fontsUsed.get(family);
    if (!names) fontsUsed.set(family, (names = new Set()));
    return names;
  };
  /** Standard fonts used (never embedded), which PDF/X does not allow. */
  const unembedded = new Set<string>();
  const fontFor = (f: FontRef): Promise<PDFFont> => {
    let custom = matchFont(candidates, f.family, f.weight, f.italic);
    if (custom && isWoff2(custom.bytes)) {
      if (!woff2Warned.has(custom.source.family)) {
        woff2Warned.add(custom.source.family);
        warnings.push(
          editable
            ? `Font "${custom.source.family}" is WOFF2, which cannot be embedded; text in ${custom.source.family} will open in Illustrator as ${standardFontFor(f)}. Register a TTF, OTF or WOFF file for export.`
            : `Font "${custom.source.family}" is WOFF2, which cannot be embedded in v1; register a TTF, OTF or WOFF file for export.`,
        );
      }
      custom = undefined;
    }
    const key = custom ? `custom:${custom.source.family}:${custom.source.weight ?? 400}:${custom.source.style ?? "normal"}` : `std:${standardFontFor(f)}`;
    let p = fontCache.get(key);
    if (!p) {
      p = (async () => {
        if (custom) {
          if (!fontkitRegistered) {
            doc.registerFontkit((await loadFontkit()) as never);
            fontkitRegistered = true;
          }
          // pdf-lib copies unsubsetted font data verbatim, which is only valid for TTF/OTF.
          // Subsetting re-encodes WOFF as TrueType.
          const subset = isWoff(custom.bytes);
          // A whole-font embed writes widths and ToUnicode only for glyphs the cmap
          // reaches. Contextual substitutions (Manrope's calt turns "-" between
          // capitals into hyphen.case) pick glyphs outside that set, which then
          // get the default 1000-unit width and no text: a gap after every such
          // hyphen, and the hyphen lost on copy. Subsetting avoids it but breaks
          // CFF (OTF) fonts, so whole embeds lay text out without substitutions.
          const features = subset ? undefined : NO_SUBSTITUTIONS;
          if (!editable) return doc.embedFont(custom.bytes, { subset, features });
          // pdf-lib names fonts "<PostScript name>-<random digits>", which Illustrator
          // cannot match to an installed font. Use the real name, tagged when subset.
          const psName = ((await loadFontkit()).create(custom.bytes).postscriptName || custom.source.family).replace(/[^\x21-\x7e]|[()<>[\]{}/%#]/g, "");
          usedFonts(custom.source.family).add(psName);
          return doc.embedFont(custom.bytes, { subset, features, customName: subset ? `${subsetTag(psName)}+${psName}` : psName });
        }
        const std = standardFontFor(f);
        const first = (f.family.split(",")[0] ?? f.family).trim().replace(/^["']|["']$/g, "");
        if (!GENERIC.has(first.toLowerCase())) {
          const face = `${f.weight}${f.italic ? " italic" : ""}`;
          warnings.push(
            editable
              ? `Font "${first}" (${face}) is not registered; text in ${first} will open in Illustrator as ${std}. Register the font file with registerFont() to embed it.`
              : `Font "${first}" (${face}) is not registered; substituted ${std}. Register the font file with registerFont() to embed it.`,
          );
        }
        if (editable) usedFonts(std.split("-")[0]!).add(std);
        unembedded.add(std);
        return doc.embedFont(std);
      })();
      fontCache.set(key, p);
    }
    return p;
  };

  let fontKeys = new Map<PDFFont, PDFName>();
  const fontKey = (font: PDFFont) => {
    let key = fontKeys.get(font);
    if (!key) fontKeys.set(font, (key = page.node.newFontDictionary(font.name, font.ref)));
    return key;
  };
  const widthMismatches: string[] = [];
  // Where the last text run ended, on screen (mm) and as drawn (pt), so the next
  // run on the same line follows the drawn text instead of overlapping it.
  let prevRun: { baseline: number; screenEnd: number; drawnEnd: number } | undefined;

  const draw = async (items: ColoredPrimitive[]) => {
    for (const p of items) {
      const special = pagePaint.special(p.color);
      if (p.kind !== "text" && (special || p.kind === "path")) {
        page.pushOperators(...specialShapeOperators(lib, p, X, Y, pagePaint));
        continue;
      }
      const color = special ? undefined : toColor(p.color);
      switch (p.kind) {
        case "rect":
          page.drawRectangle({ x: X(p.x), y: Y(p.y + p.height), width: p.width * K, height: p.height * K, color: color! });
          break;
        case "line":
          page.drawLine({ start: { x: X(p.x1), y: Y(p.y1) }, end: { x: X(p.x2), y: Y(p.y2) }, thickness: p.strokeWidth * K, color: color! });
          break;
        case "circle":
          page.drawCircle({ x: X(p.cx), y: Y(p.cy), size: p.r * K, borderColor: color!, borderWidth: p.strokeWidth * K });
          break;
        case "text": {
          const font = await fontFor(p.font);
          let text = p.text;
          if (font.getCharacterSet) {
            const set = new Set(font.getCharacterSet());
            const missing = [...text].filter((ch) => !set.has(ch.codePointAt(0)!));
            if (missing.length) {
              warnings.push(`Characters ${[...new Set(missing)].join(" ")} are not available in the PDF font for "${text}"; replaced with "?".`);
              text = [...text].map((ch) => (set.has(ch.codePointAt(0)!) ? ch : "?")).join("");
            }
          }
          const size = p.fontSize * K;
          // Letter-spacing follows every character, the last included, as the
          // browser lays it out; the measured width already contains it.
          const tracking = (p.letterSpacing ?? 0) * K;
          const natural = font.widthOfTextAtSize(text, size) + tracking * [...text].length;
          if (editable) {
            // Natural width, no transform: Illustrator shows 100% horizontal scale.
            if (p.width !== undefined && p.width > 0 && Math.abs(natural / (p.width * K) - 1) > WIDTH_TOLERANCE) {
              widthMismatches.push(`"${text}" (${Math.round((natural / (p.width * K)) * 100)}%)`);
            }
            const follows =
              prevRun && p.align !== "center" && Math.abs(p.baseline - prevRun.baseline) < 0.01 && Math.abs(p.x - prevRun.screenEnd) < 0.1;
            const x = follows ? prevRun!.drawnEnd : X(p.x) - (p.align === "center" ? natural / 2 : 0);
            const y = Y(p.baseline);
            prevRun = p.width !== undefined && p.align !== "center" ? { baseline: p.baseline, screenEnd: p.x + p.width, drawnEnd: x + natural } : undefined;
            // Character spacing is graphics state and there is no q/Q here, so
            // it is set back to zero for the runs that follow.
            const spacing = tracking ? [setCharacterSpacing(tracking)] : [];
            const resetSpacing = tracking ? [setCharacterSpacing(0)] : [];
            if (special) {
              // No q/Q around text in editable mode: overprint is switched on and back off.
              page.pushOperators(
                ...(p.color.overprint ? [pagePaint.overprint(true)] : []),
                beginText(),
                ...pagePaint.fill(p.color),
                setFontAndSize(fontKey(font), size),
                ...spacing,
                setTextMatrix(1, 0, 0, 1, x, y),
                showText(font.encodeText(text)),
                ...resetSpacing,
                endText(),
              );
              if (p.underline) page.pushOperators(...pagePaint.fill(p.color), lib.rectangle(x, y - size * 0.12, natural, size * 0.06), lib.fill());
              if (p.color.overprint) page.pushOperators(pagePaint.overprint(false));
              break;
            }
            page.pushOperators(
              beginText(),
              setFillingColor(color!),
              setFontAndSize(fontKey(font), size),
              ...spacing,
              setTextMatrix(1, 0, 0, 1, x, y),
              showText(font.encodeText(text)),
              ...resetSpacing,
              endText(),
            );
            if (p.underline) page.drawRectangle({ x, y: y - size * 0.12, width: natural, height: size * 0.06, color: color! });
            break;
          }
          let sx = 1;
          if (p.width !== undefined && natural > 0) {
            sx = (p.width * K) / natural;
            if (sx < 0.5 || sx > 2) {
              warnings.push(`Text "${text}" would need ${Math.round(sx * 100)}% horizontal scaling to match the screen layout; drawn unscaled.`);
              sx = 1;
            }
          }
          const x = X(p.x) - (p.align === "center" ? (natural * sx) / 2 : 0);
          page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, 1, x, Y(p.baseline)));
          // Inside q/Q, so the spacing ends with this run.
          if (tracking) page.pushOperators(setCharacterSpacing(tracking));
          if (special) {
            page.pushOperators(
              ...(p.color.overprint ? [pagePaint.overprint(true)] : []),
              ...pagePaint.fill(p.color),
              beginText(),
              setFontAndSize(fontKey(font), size),
              setTextMatrix(1, 0, 0, 1, 0, 0),
              showText(font.encodeText(text)),
              endText(),
            );
            if (p.underline) page.pushOperators(lib.rectangle(0, -size * 0.12, natural, size * 0.06), lib.fill());
          } else {
            page.drawText(text, { x: 0, y: 0, size, font, color: color! });
            if (p.underline) page.drawRectangle({ x: 0, y: -size * 0.12, width: natural, height: size * 0.06, color: color! });
          }
          page.pushOperators(popGraphicsState());
          break;
        }
      }
    }
  };

  for (let i = 0; i < input.pages.length; i++) {
    const pg = input.pages[i]!;
    if (i > 0) {
      addPage(pg);
      pagePaint = paintFor(pageResources);
      fontKeys = new Map();
      prevRun = undefined;
    }
    if (editable) {
      // No outer clip: Illustrator turns it into a clip group around everything,
      // and the TrimBox and BleedBox already record the page geometry.
      await draw(pg.artwork);
      // Illustrator flattens optional content (layers) and ignores q/Q, but opens a
      // Form XObject as a group, so the marks become one group that can be deleted.
      if (pg.markPrimitives.length) {
        let formResources: PDFDict | undefined;
        const formPaint = paintFor(() => (formResources ??= doc.context.obj({})));
        const ops = pg.markPrimitives.flatMap((p) => shapeOperators(lib, p, X, Y, toColor, formPaint));
        const form = doc.context.obj({ Type: "XObject", Subtype: "Form", BBox: [0, 0, pageW, pageH] });
        if (formResources) form.set(PDFName.of("Resources"), formResources);
        const ref = doc.context.register(lib.PDFContentStream.of(form, ops));
        page.pushOperators(lib.drawObject(page.node.newXObject("Marks", ref)));
      }
    } else {
      // Artwork, clipped to the bleed box.
      page.pushOperators(
        pushGraphicsState(),
        rectangle(X(-spec.bleed), Y(h + spec.bleed), (w + 2 * spec.bleed) * K, (h + 2 * spec.bleed) * K),
        clip(),
        endPath(),
      );
      await draw(pg.artwork);
      page.pushOperators(popGraphicsState());
      await draw(pg.markPrimitives);
    }
  }
  if (editable) {
    if (widthMismatches.length) {
      const shown = widthMismatches.slice(0, 5).join(", ");
      const more = widthMismatches.length > 5 ? ` and ${widthMismatches.length - 5} more` : "";
      warnings.push(
        `Text drawn at its natural width differs from the screen layout by more than ${WIDTH_TOLERANCE * 100}%: ${shown}${more}. Lines may break differently when edited in Illustrator.`,
      );
    }
    if (fontsUsed.size) {
      const list = [...fontsUsed].map(([family, names]) => `${family} (${[...names].join(", ")})`).join("; ");
      warnings.push(`Fonts used: ${list}. Text stays editable in Illustrator only where these fonts are installed.`);
    }
  }

  if (input.report?.length) await drawReport(lib, doc, input.report);

  if (input.pdfx && unembedded.size) {
    throw new PdfxError([`fonts ${[...unembedded].join(", ")} are not embedded; register the font files with registerFont() or pass them in options.fonts`]);
  }

  const title = input.title ?? input.pages[0]!.spec.id;
  doc.setTitle(title);
  doc.setProducer("@crasi/prepress");
  doc.setCreator("@crasi/prepress");
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  if (input.info) {
    const infoDict = (doc as unknown as { getInfoDict(): { set(k: unknown, v: unknown): void } }).getInfoDict();
    for (const [k, v] of Object.entries(input.info)) infoDict.set(PDFName.of(k), PDFString.of(v));
  }
  for (const a of input.attachments ?? []) {
    await doc.attach(a.data, a.name, { mimeType: a.mimeType, description: a.description, creationDate: now, modificationDate: now });
  }
  if (input.pdfx) {
    const { PDFHexString, PDFArray } = lib;
    const intent = input.pdfx.outputIntent;
    const profile = doc.context.register(doc.context.flateStream(intent.profile, { N: 4 }));
    const outputIntent = doc.context.obj({
      Type: "OutputIntent",
      S: "GTS_PDFX",
      OutputConditionIdentifier: PDFString.of(intent.identifier),
      OutputCondition: PDFString.of(intent.condition ?? intent.identifier),
      RegistryName: PDFString.of(intent.registry ?? "http://www.color.org"),
      Info: PDFString.of(intent.info ?? intent.condition ?? intent.identifier),
      DestOutputProfile: profile,
    });
    doc.catalog.set(PDFName.of("OutputIntents"), doc.context.obj([outputIntent]));
    const documentId = stableUuid(`${title}|${now.toISOString()}|${input.pages.map((p) => p.spec.id).join(",")}`);
    const xmp = pdfxXmp({ title, producer: "@crasi/prepress", date: now, documentId });
    const metadata = doc.context.stream(new TextEncoder().encode(xmp), { Type: "Metadata", Subtype: "XML" });
    doc.catalog.set(PDFName.of("Metadata"), doc.context.register(metadata));
    const info = (doc as unknown as { getInfoDict(): { set(k: unknown, v: unknown): void } }).getInfoDict();
    info.set(PDFName.of("Trapped"), PDFName.of("False"));
    info.set(PDFName.of("GTS_PDFXVersion"), PDFString.of("PDF/X-4"));
    const id = PDFHexString.of(documentId.replace(/-/g, ""));
    const ids = PDFArray.withContext(doc.context);
    ids.push(id);
    ids.push(id);
    doc.context.trailerInfo.ID = ids;
  }
  // pdf-lib otherwise yields with setTimeout every 50 objects; background tabs
  // throttle timers to as little as once a minute, which stalls the export.
  const bytes = await doc.save({ objectsPerTick: Infinity });
  if (input.pdfx) {
    // PDF/X-4 is based on PDF 1.6. pdf-lib always writes a 1.7 header and uses
    // nothing newer than 1.5 (object and cross-reference streams); the two
    // headers have the same length, so no offset changes.
    const header = new TextEncoder().encode("%PDF-1.6");
    if (String.fromCharCode(...bytes.subarray(0, 8)) !== "%PDF-1.7") throw new Error("Unexpected PDF header from pdf-lib");
    bytes.set(header, 0);
  }
  return bytes;
}

/** Replaces characters the standard fonts cannot encode (WinAnsi) with close ASCII. */
function winAnsiSafe(font: PDFFont, text: string): string {
  const map: Record<string, string> = { "≥": ">=", "≤": "<=", "℮": "e", "›": ">", "→": "->", "✓": "v", "²": "2", "\u00a0": " ", "\u202f": " " };
  return [...text]
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return map[ch] ?? "?";
      }
    })
    .join("");
}

/** Draws report lines on A4 pages after the artwork. Proof pages: RGB, standard fonts. */
async function drawReport(lib: typeof import("pdf-lib"), doc: import("pdf-lib").PDFDocument, lines: readonly ReportLine[]) {
  const regular = await doc.embedFont(lib.StandardFonts.Helvetica);
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, margin = 50, maxW = W - 2 * margin;
  const style = {
    title: { font: bold, size: 16, color: lib.rgb(0, 0, 0), gap: 8 },
    heading: { font: bold, size: 12, color: lib.rgb(0, 0, 0), gap: 10 },
    body: { font: regular, size: 9.5, color: lib.rgb(0.1, 0.1, 0.1), gap: 1 },
    error: { font: bold, size: 9.5, color: lib.rgb(0.8, 0.15, 0.17), gap: 6 },
    warn: { font: bold, size: 9.5, color: lib.rgb(0.75, 0.45, 0), gap: 6 },
    muted: { font: regular, size: 8.5, color: lib.rgb(0.4, 0.4, 0.4), gap: 1 },
  } as const;
  let page = doc.addPage([W, H]);
  let y = H - margin;
  for (const line of lines) {
    const st = style[line.style];
    const text = winAnsiSafe(st.font, line.text);
    // Greedy word wrap.
    const words = text.split(/\s+/);
    const wrapped: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && st.font.widthOfTextAtSize(next, st.size) > maxW) {
        wrapped.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) wrapped.push(cur);
    y -= st.gap;
    for (const t of wrapped) {
      if (y - st.size < margin) {
        page = doc.addPage([W, H]);
        y = H - margin;
      }
      y -= st.size * 1.25;
      page.drawText(t, { x: margin, y, size: st.size, font: st.font, color: st.color });
    }
  }
}
