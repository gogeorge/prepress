"use client";

import { useContext, useRef, type CSSProperties } from "react";
import type { LineNode } from "../preflight/types.js";
import { ArtboardContext, PanelContext, useArtboardNode } from "./context.js";
import { nodeId } from "./textNode.js";
import { useInks } from "./useInks.js";

export interface LineProps {
  /** Default "horizontal". */
  orientation?: "horizontal" | "vertical";
  /** Length in the Artboard's unit. Default: the full width (or height) of the container. */
  length?: number;
  /** Thickness in points. Default 0.5 pt. */
  thickness?: number;
  /** Ink name. Default: the InkProvider's default ink. */
  ink?: string;
  /** Overrides the identifier used in issues. */
  name?: string;
  className?: string;
  style?: CSSProperties;
}

/** A printed rule (divider), e.g. between sections or rows of a table. Checked by `print.lineWidth`. */
export function Line({ orientation = "horizontal", length, thickness = 0.5, ink, name, className, style }: LineProps) {
  const artboard = useContext(ArtboardContext);
  const panel = useContext(PanelContext);
  const inks = useInks();
  const ref = useRef<HTMLDivElement>(null);
  const inkName = ink ?? inks.defaultInk;
  const horizontal = orientation === "horizontal";
  const len = length === undefined ? "100%" : `${artboard ? artboard.toMm(length) : length}mm`;

  useArtboardNode({
    baseId: () => name ?? nodeId(panel?.name, "Line"),
    element: () => ref.current,
    measure: (env) => {
      const el = ref.current;
      if (!el) return null;
      const r = env.toMm(el.getBoundingClientRect());
      const node: Omit<LineNode, "id"> = {
        kind: "line",
        component: "Line",
        orientation,
        strokeWidthMm: horizontal ? r.height : r.width,
        bbox: r,
        inks: [inkName],
      };
      if (panel) node.panel = panel.name;
      return node;
    },
    paint: (env) => {
      const el = ref.current;
      return el ? [{ kind: "rect", ...env.toMm(el.getBoundingClientRect()), fill: inkName }] : [];
    },
  });

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={orientation}
      className={className}
      data-prepress-node="Line"
      style={{
        flex: "none",
        alignSelf: length === undefined ? "stretch" : undefined,
        width: horizontal ? (length === undefined ? undefined : len) : `${thickness}pt`,
        height: horizontal ? `${thickness}pt` : len,
        background: inks.preview(inkName),
        ...style,
      }}
    />
  );
}
