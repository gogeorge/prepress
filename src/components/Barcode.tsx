"use client";

import { useContext, useMemo, useRef, type CSSProperties } from "react";
import { EAN13_BAR_HEIGHT_MM, ean13Geometry, ean13HriPositions, encodeEan13, type Ean13Encoding } from "../barcode/ean13.js";
import type { BarcodeNode, Rect } from "../preflight/types.js";
import type { Primitive } from "../export/types.js";
import { ArtboardContext, PanelContext, useArtboardNode } from "./context.js";
import { nodeId } from "./textNode.js";
import { useInks } from "./useInks.js";

export interface BarcodeProps {
  /** Symbology. Only "ean13" in v1. */
  type: "ean13";
  /** 13 digits, or 12 digits to have the check digit computed. */
  value: string;
  /** Size relative to nominal (1 = 100% = 0.330 mm X-dimension). GS1 allows 0.8–2.0. Default 1. */
  magnification?: number;
  /**
   * Height of the data bars, in the Artboard's unit. Default: the full height
   * for the magnification (22.85 mm at 100%). Anything less truncates the
   * symbol, which `gs1.barHeight` reports.
   */
  barHeight?: number;
  /** Ink for bars and digits. Default: the InkProvider's default ink. */
  ink?: string;
  /** Print the human-readable digits. Default true. */
  showDigits?: boolean;
  /** Font family for the digits. Default an OCR-B / monospace stack. */
  digitFont?: string;
  /** Overrides the identifier used in issues. */
  name?: string;
  className?: string;
  style?: CSSProperties;
}

const DIGIT_FONT = '"OCR-B", "OCRB", "OCR B", ui-monospace, "Courier New", monospace';

function tryEncode(value: string): Ean13Encoding | null {
  try {
    return encodeEan13(value);
  } catch {
    return null;
  }
}

/** EAN-13 barcode rendered as SVG, with quiet zones reserved on both sides. */
export function Barcode({ type, value, magnification = 1, barHeight, ink, showDigits = true, digitFont = DIGIT_FONT, name, className, style }: BarcodeProps) {
  const inks = useInks();
  const artboard = useContext(ArtboardContext);
  const panel = useContext(PanelContext);
  const ref = useRef<SVGSVGElement>(null);
  const inkName = ink ?? inks.defaultInk;
  const color = inks.preview(inkName);
  const barHeightMm = barHeight === undefined ? undefined : artboard ? artboard.toMm(barHeight) : barHeight;
  const g = useMemo(() => ean13Geometry(magnification, barHeightMm), [magnification, barHeightMm]);
  const enc = useMemo(() => tryEncode(value), [value]);
  const hri = useMemo(() => ean13HriPositions(g), [g]);

  const height = showDigits ? g.totalHeight : g.guardHeight;

  /**
   * Symbol placement in mm, measured from the rendered SVG, so CSS scaling is
   * taken into account: `s` scales horizontally, `sy` vertically.
   */
  const place = (toMm: (r: DOMRect) => Rect) => {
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
      const x = g.x * s;
      const guardH = g.guardHeight * sy;
      const barsRect = { x: ox + g.quietLeft * s, y: oy, width: g.barsWidth * s, height: guardH };
      const firstDigitLeft = showDigits ? ox + (hri[0]! - 0.35 * g.hriFontSize) * s : barsRect.x;
      const bottom = showDigits ? oy + g.totalHeight * sy : oy + guardH;
      const node: Omit<BarcodeNode, "id"> = {
        kind: "barcode",
        component: "Barcode",
        symbology: "ean13",
        value,
        magnification: magnification * s,
        xDimensionMm: x,
        barHeightMm: g.barHeight * sy,
        fullBarHeightMm: EAN13_BAR_HEIGHT_MM * magnification * s,
        bbox: { x: firstDigitLeft, y: oy, width: barsRect.x + barsRect.width - firstDigitLeft, height: bottom - oy },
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
        [...enc.digits].forEach((d, i) =>
          out.push({
            kind: "text",
            text: d,
            x: ox + hri[i]! * s,
            baseline: oy + g.hriBaseline * sy,
            fontSize: g.hriFontSize * s,
            font: { family: digitFont, weight: 400, italic: false },
            fill: inkName,
            align: "center",
          }),
        );
      }
      return out;
    },
  });

  return (
    <svg
      ref={ref}
      role="img"
      aria-label={`EAN-13 ${value}`}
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
            [...enc.digits].map((d, i) => (
              <text key={i} x={hri[i]} y={g.hriBaseline} fontSize={g.hriFontSize} fontFamily={digitFont} textAnchor="middle">
                {d}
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
