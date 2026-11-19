"use client";

import { useContext, useMemo, useRef, type CSSProperties } from "react";
import { encodeDataMatrix } from "../barcode/datamatrix.js";
import { gs1DataString, parseGs1 } from "../barcode/gs1.js";
import { encodeLinear, LINEAR_SPECS, linearGeometry, linearHri, type LinearEncoding, type LinearSymbology } from "../barcode/linear.js";
import { encodeQr, type MatrixSymbol, type QrErrorCorrection } from "../barcode/qr.js";
import type { Primitive } from "../export/types.js";
import type { BarcodeNode, Rect } from "../preflight/types.js";
import { ArtboardContext, PanelContext, useArtboardNode, type MeasureEnv } from "./context.js";
import { nodeId } from "./textNode.js";
import { useInks } from "./useInks.js";

interface CommonProps {
  /** Ink for the bars or modules. Default: the InkProvider's default ink. */
  ink?: string;
  /** Overrides the identifier used in issues. */
  name?: string;
  className?: string;
  style?: CSSProperties;
}

export interface LinearBarcodeProps extends CommonProps {
  type: LinearSymbology;
  /** Digits, with or without the check digit (EAN-13: 12/13, EAN-8: 7/8, UPC-A: 11/12). */
  value: string;
  /** Size relative to nominal (1 = 100% = 0.330 mm X-dimension). GS1 allows 0.8–2.0. Default 1. */
  magnification?: number;
  /**
   * Height of the data bars, in the Artboard's unit. Default: the full height
   * for the magnification. Anything less truncates the symbol, which
   * `gs1.barHeight` reports.
   */
  barHeight?: number;
  /** Print the human-readable digits. Default true. */
  showDigits?: boolean;
  /** Font family for the digits. Default an OCR-B / monospace stack. */
  digitFont?: string;
}

export interface MatrixBarcodeProps extends CommonProps {
  type: "qr" | "datamatrix";
  /**
   * Text to encode. With `gs1`, a GS1 element string such as
   * "(01)09506000134352(17)251231(10)AB12". For a GS1 Digital Link QR Code,
   * pass the URI from `gs1DigitalLink()` without `gs1`.
   */
  value: string;
  /** Encode `value` as GS1 data (FNC1 first, separators between variable-length fields). Default false. */
  gs1?: boolean;
  /** Module (X) size in mm. Default 0.5. */
  moduleSize?: number;
  /** QR Code error correction level. Default "M". */
  errorCorrection?: QrErrorCorrection;
  /** Data Matrix shape. Default "square". */
  shape?: "square" | "rectangle";
}

export type BarcodeProps = LinearBarcodeProps | MatrixBarcodeProps;

const DIGIT_FONT = '"OCR-B", "OCRB", "OCR B", ui-monospace, "Courier New", monospace';
const LABELS = { ean13: "EAN-13", ean8: "EAN-8", upca: "UPC-A", qr: "QR Code", datamatrix: "Data Matrix" } as const;

/** Barcode rendered as SVG with its quiet zones reserved: EAN-13, EAN-8, UPC-A, QR Code or Data Matrix (optionally GS1). */
const isMatrix = (p: BarcodeProps): p is MatrixBarcodeProps => p.type === "qr" || p.type === "datamatrix";

export function Barcode(props: BarcodeProps) {
  return isMatrix(props) ? <MatrixBarcode {...props} /> : <LinearBarcode {...(props as LinearBarcodeProps)} />;
}

function tryEncode(type: LinearSymbology, value: string): LinearEncoding | null {
  try {
    return encodeLinear(type, value);
  } catch {
    return null;
  }
}

function LinearBarcode({ type, value, magnification = 1, barHeight, ink, showDigits = true, digitFont = DIGIT_FONT, name, className, style }: LinearBarcodeProps) {
  const inks = useInks();
  const artboard = useContext(ArtboardContext);
  const panel = useContext(PanelContext);
  const ref = useRef<SVGSVGElement>(null);
  const inkName = ink ?? inks.defaultInk;
  const color = inks.preview(inkName);
  const barHeightMm = barHeight === undefined ? undefined : artboard ? artboard.toMm(barHeight) : barHeight;
  const g = useMemo(() => linearGeometry(type, magnification, barHeightMm), [type, magnification, barHeightMm]);
  const enc = useMemo(() => tryEncode(type, value), [type, value]);
  const hri = useMemo(() => (enc ? linearHri(g, enc.digits) : []), [g, enc]);
  const height = showDigits ? g.totalHeight : g.guardHeight;

  /** Placement in mm, measured from the rendered SVG, so CSS scaling is taken into account: `s` horizontally, `sy` vertically. */
  const place = (toMm: MeasureEnv["toMm"]) => {
    const el = ref.current;
    if (!el) return null;
    const r = toMm(el.getBoundingClientRect());
    const s = r.width / g.totalWidth;
    const sy = r.height > 0 ? r.height / height : s;
    return { ox: r.x, oy: r.y, s, sy };
  };

  useArtboardNode({
    baseId: () => name ?? nodeId(panel?.name, "Barcode", type === "ean13" ? undefined : type),
    element: () => ref.current,
    measure: (env) => {
      const p = place(env.toMm);
      if (!p) return null;
      const { ox, oy, s, sy } = p;
      const guardH = g.guardHeight * sy;
      const barsRect = { x: ox + g.quietLeft * s, y: oy, width: g.barsWidth * s, height: guardH };
      const leftmost = showDigits && hri.length ? Math.min(barsRect.x, ox + (hri[0]!.x - 0.35 * g.hriFontSize * hri[0]!.scale) * s) : barsRect.x;
      const lastHri = hri.at(-1);
      const rightmost = showDigits && lastHri ? Math.max(barsRect.x + barsRect.width, ox + (lastHri.x + 0.35 * g.hriFontSize * lastHri.scale) * s) : barsRect.x + barsRect.width;
      const bottom = showDigits ? oy + g.totalHeight * sy : oy + guardH;
      const node: Omit<BarcodeNode, "id"> = {
        kind: "barcode",
        component: "Barcode",
        symbology: type,
        value,
        magnification: magnification * s,
        xDimensionMm: g.x * s,
        barHeightMm: g.barHeight * sy,
        fullBarHeightMm: LINEAR_SPECS[type].barHeightMm * magnification * s,
        bbox: { x: leftmost, y: oy, width: rightmost - leftmost, height: bottom - oy },
        barsRect,
        quietZones: {
          left: { x: ox, y: oy, width: g.quietLeft * s, height: guardH },
          right: { x: barsRect.x + barsRect.width, y: oy, width: g.quietRight * s, height: guardH },
        },
        inks: [inkName],
      };
      if (panel) node.panel = panel.name;
      return node;
    },
    paint: (env) => {
      const p = place(env.toMm);
      if (!p || !enc) return [];
      const { ox, oy, s, sy } = p;
      const out: Primitive[] = enc.bars.map((b) => ({
        kind: "rect",
        x: ox + (g.quietLeft + b.x * g.x) * s,
        y: oy,
        width: b.width * g.x * s,
        height: (b.guard ? g.guardHeight : g.barHeight) * sy,
        fill: inkName,
      }));
      if (showDigits) {
        for (const d of hri)
          out.push({
            kind: "text",
            text: d.text,
            x: ox + d.x * s,
            baseline: oy + g.hriBaseline * sy,
            fontSize: g.hriFontSize * d.scale * s,
            font: { family: digitFont, weight: 400, italic: false },
            fill: inkName,
            align: "center",
          });
      }
      return out;
    },
  });

  return (
    <svg
      ref={ref}
      role="img"
      aria-label={`${LABELS[type]} ${value}`}
      className={className}
      data-prepress-node="Barcode"
      width={`${g.totalWidth}mm`}
      height={`${height}mm`}
      viewBox={`0 0 ${g.totalWidth} ${height}`}
      style={{ display: "block", flex: "none", overflow: "visible", ...style }}
    >
      {enc ? (
        <g fill={color}>
          {enc.bars.map((b, i) => (
            <rect key={i} x={g.quietLeft + b.x * g.x} y={0} width={b.width * g.x} height={b.guard ? g.guardHeight : g.barHeight} />
          ))}
          {showDigits &&
            hri.map((d, i) => (
              <text key={i} x={d.x} y={g.hriBaseline} fontSize={g.hriFontSize * d.scale} fontFamily={digitFont} textAnchor="middle">
                {d.text}
              </text>
            ))}
        </g>
      ) : (
        <g stroke="#e5484d" strokeWidth={0.3} fill="none">
          <rect x={g.quietLeft} y={0} width={g.barsWidth} height={g.barHeight} />
          <path d={`M${g.quietLeft} 0L${g.quietLeft + g.barsWidth} ${g.barHeight}M${g.quietLeft + g.barsWidth} 0L${g.quietLeft} ${g.barHeight}`} />
        </g>
      )}
    </svg>
  );
}

type MatrixResult = { symbol: MatrixSymbol; error?: undefined } | { symbol?: undefined; error: string };

function encodeMatrix(type: "qr" | "datamatrix", value: string, gs1: boolean, ecl: QrErrorCorrection | undefined, shape: "square" | "rectangle" | undefined): MatrixResult {
  let text = value;
  if (gs1) {
    const parsed = parseGs1(value);
    if (!parsed.valid) return { error: parsed.message };
    text = gs1DataString(parsed.elements);
  }
  try {
    if (type === "qr") return { symbol: encodeQr(text, { gs1, ...(ecl ? { errorCorrection: ecl } : {}) }) };
    return { symbol: encodeDataMatrix(text, { gs1, ...(shape ? { shape } : {}) }) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Horizontal runs of dark modules per row, for compact SVG and export. */
function runs(modules: boolean[][]): Array<{ x: number; y: number; w: number }> {
  const out: Array<{ x: number; y: number; w: number }> = [];
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let e = x;
      while (e < row.length && row[e]) e++;
      out.push({ x, y, w: e - x });
      x = e;
    }
  });
  return out;
}

function MatrixBarcode({ type, value, gs1 = false, moduleSize = 0.5, errorCorrection, shape, ink, name, className, style }: MatrixBarcodeProps) {
  const inks = useInks();
  const panel = useContext(PanelContext);
  const ref = useRef<SVGSVGElement>(null);
  const inkName = ink ?? inks.defaultInk;
  const color = inks.preview(inkName);
  const result = useMemo(() => encodeMatrix(type, value, gs1, errorCorrection, shape), [type, value, gs1, errorCorrection, shape]);
  const sym = result.symbol;
  // Without a symbol, reserve a 22-module placeholder so the layout does not jump.
  const cols = sym?.width ?? 22, rows = sym?.height ?? 22;
  const q = sym?.quietZone ?? (type === "qr" ? 4 : 1);
  const totalW = (cols + 2 * q) * moduleSize;
  const totalH = (rows + 2 * q) * moduleSize;
  const dark = useMemo(() => (sym ? runs(sym.modules) : []), [sym]);

  const place = (toMm: MeasureEnv["toMm"]) => {
    const el = ref.current;
    if (!el) return null;
    const r = toMm(el.getBoundingClientRect());
    return { ox: r.x, oy: r.y, xs: r.width / (cols + 2 * q), ys: r.height / (rows + 2 * q) };
  };

  useArtboardNode({
    baseId: () => name ?? nodeId(panel?.name, "Barcode", type),
    element: () => ref.current,
    measure: (env) => {
      const p = place(env.toMm);
      if (!p) return null;
      const { ox, oy, xs, ys } = p;
      const bars: Rect = { x: ox + q * xs, y: oy + q * ys, width: cols * xs, height: rows * ys };
      const node: Omit<BarcodeNode, "id"> = {
        kind: "barcode",
        component: "Barcode",
        symbology: type,
        value,
        magnification: xs / moduleSize,
        xDimensionMm: Math.min(xs, ys),
        bbox: bars,
        barsRect: bars,
        quietZones: {
          left: { x: ox, y: bars.y, width: q * xs, height: bars.height },
          right: { x: bars.x + bars.width, y: bars.y, width: q * xs, height: bars.height },
          top: { x: bars.x, y: oy, width: bars.width, height: q * ys },
          bottom: { x: bars.x, y: bars.y + bars.height, width: bars.width, height: q * ys },
        },
        inks: [inkName],
      };
      if (gs1) node.gs1 = true;
      if (result.error) node.encodeError = result.error;
      if (panel) node.panel = panel.name;
      return node;
    },
    paint: (env) => {
      const p = place(env.toMm);
      if (!p || !sym) return [];
      const { ox, oy, xs, ys } = p;
      return dark.map((r) => ({ kind: "rect" as const, x: ox + (q + r.x) * xs, y: oy + (q + r.y) * ys, width: r.w * xs, height: ys, fill: inkName }));
    },
  });

  return (
    <svg
      ref={ref}
      role="img"
      aria-label={`${LABELS[type]} ${value}`}
      className={className}
      data-prepress-node="Barcode"
      width={`${totalW}mm`}
      height={`${totalH}mm`}
      viewBox={`${-q} ${-q} ${cols + 2 * q} ${rows + 2 * q}`}
      shapeRendering="crispEdges"
      style={{ display: "block", flex: "none", overflow: "visible", ...style }}
    >
      {sym ? (
        <path fill={color} d={dark.map((r) => `M${r.x} ${r.y}h${r.w}v1h${-r.w}z`).join("")} />
      ) : (
        <g stroke="#e5484d" strokeWidth={0.5} fill="none">
          <rect x={0} y={0} width={cols} height={rows} />
          <path d={`M0 0L${cols} ${rows}M${cols} 0L0 ${rows}`} />
        </g>
      )}
    </svg>
  );
}
