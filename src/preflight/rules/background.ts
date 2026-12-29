import { PAPER } from "../../inks/index.js";
import type { PanelNode, PreflightDocument, Rect } from "../types.js";

/**
 * Ink painted behind the centre of `r`: the background of the last panel (in
 * paint order) whose painted background covers that point, or paper.
 */
export function backgroundInkAt(doc: PreflightDocument, r: Rect): string {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  let ink = PAPER;
  for (const n of doc.nodes) {
    if (n.kind !== "panel") continue;
    const bg = (n as PanelNode).background;
    if (!bg) continue;
    const b = bg.rect;
    if (cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height) ink = bg.ink;
  }
  return ink;
}
