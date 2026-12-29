"use client";

import { useContext, useEffect, useRef, type CSSProperties } from "react";
import type { PathSegment } from "../export/types.js";
import type { DielineNode, Rect } from "../preflight/types.js";
import { ptToMm } from "../units/index.js";
import { segmentsBounds, svgToSegments, type SvgElementLike } from "../svg/geometry.js";
import { ArtboardContext, useArtboardNode } from "./context.js";

export interface DielineProps {
  /** URL of an SVG dieline. Shown as an image, so scripts inside it never run. */
  src: string;
  /** Show the dieline on screen. Default true. */
  visible?: boolean;
  /** Box the SVG's viewBox maps onto: the trim (default) or the trim plus bleed. */
  area?: "trim" | "bleed";
  /** On-screen opacity, 0–1. Default 0.9. */
  opacity?: number;
  /**
   * Export the die line as vector paths in `ink`, on its own separation and
   * overprinting (with `colorMode: "cmyk"`). The SVG is fetched and parsed as
   * data; nothing in it runs. Default false: the dieline is a screen guide only.
   */
  print?: boolean;
  /** Spot ink for the printed die line; declare it with `type: "spot", technical: true`. Default "dieline". */
  ink?: string;
  /** Stroke width of the printed die line, in points. Default 0.25 pt. */
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

interface Loaded {
  src: string;
  root?: SvgElementLike;
  error?: string;
}

async function loadSvg(src: string): Promise<Loaded> {
  try {
    const res = await fetch(src);
    if (!res.ok) return { src, error: `HTTP ${res.status} loading ${src}` };
    const text = await res.text();
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.getElementsByTagName("parsererror").length || root.tagName.replace(/^.*:/, "").toLowerCase() !== "svg") {
      return { src, error: `${src} is not a valid SVG file` };
    }
    return { src, root };
  } catch (e) {
    return { src, error: `Could not load ${src}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Overlays a dieline on the artboard. By default it is a non-printing screen
 * guide, excluded from preflight and export; with `print` it is also exported
 * as a die line in its own spot ink.
 */
export function Dieline({ src, visible = true, area = "trim", opacity = 0.9, print = false, ink = "dieline", strokeWidth = 0.25, className, style }: DielineProps) {
  const artboard = useContext(ArtboardContext);
  const [w, h] = artboard?.spec.trim ?? [0, 0];
  const b = area === "bleed" ? artboard?.spec.bleed ?? 0 : 0;
  const loaded = useRef<Loaded | null>(null);
  const loading = useRef<Promise<Loaded> | null>(null);

  useEffect(() => {
    if (!print) return;
    if (loaded.current?.src === src) return;
    let live = true;
    loaded.current = null;
    const p = loadSvg(src);
    loading.current = p;
    p.then((r) => {
      if (!live) return;
      loaded.current = r;
      artboard?.requestMeasure();
    });
    return () => {
      live = false;
    };
  }, [print, src, artboard]);

  const box = (): Rect => ({ x: -b, y: -b, width: w + 2 * b, height: h + 2 * b });
  const paths = (): PathSegment[][] => (loaded.current?.root ? svgToSegments(loaded.current.root, box()) : []);

  useArtboardNode({
    baseId: () => "Dieline",
    element: () => null,
    pending: () => (print ? loading.current ?? undefined : undefined),
    measure: () => {
      if (!print || !loaded.current) return null;
      const p = paths();
      const node: Omit<DielineNode, "id"> = { kind: "dieline", component: "Dieline", paths: p.length, bbox: segmentsBounds(p) ?? box(), inks: [ink] };
      if (loaded.current.error) node.error = loaded.current.error;
      return node;
    },
    paint: () => (print ? paths().map((segments) => ({ kind: "path" as const, segments, stroke: ink, strokeWidth: ptToMm(strokeWidth) })) : []),
  });

  if (!visible) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-prepress-dieline=""
      className={className}
      style={{
        position: "absolute",
        left: `${-b}mm`,
        top: `${-b}mm`,
        width: `${w + 2 * b}mm`,
        height: `${h + 2 * b}mm`,
        pointerEvents: "none",
        userSelect: "none",
        opacity,
        zIndex: 10,
        ...style,
      }}
    />
  );
}
