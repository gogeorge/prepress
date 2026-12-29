/**
 * Compares two display lists (what `ArtboardHandle.paint()` returns, or the
 * primitives stored with an approved version) and reports what changed.
 * Pure: no DOM.
 */
import type { Primitive } from "../export/types.js";
import type { Rect } from "../preflight/types.js";
import { segmentsBounds } from "../svg/geometry.js";

export type ChangeType = "added" | "removed" | "changed" | "moved";

export interface DisplayChange {
  type: ChangeType;
  kind: Primitive["kind"];
  /** Where to look, in mm: the new position (or the old one for removals). */
  bbox: Rect;
  before?: Primitive;
  after?: Primitive;
  description: string;
}

export interface DiffOptions {
  /** Positions and sizes closer than this are equal, in mm. Default 0.05. */
  tolerance?: number;
}

/** Area a primitive covers, in mm. */
export function primitiveBounds(p: Primitive): Rect {
  switch (p.kind) {
    case "rect":
      return { x: p.x, y: p.y, width: p.width, height: p.height };
    case "text": {
      const w = p.width ?? p.fontSize * 0.55 * p.text.length;
      const x = p.align === "center" ? p.x - w / 2 : p.x;
      return { x, y: p.baseline - p.fontSize * 0.8, width: w, height: p.fontSize };
    }
    case "line":
      return { x: Math.min(p.x1, p.x2), y: Math.min(p.y1, p.y2) - p.strokeWidth / 2, width: Math.abs(p.x2 - p.x1), height: Math.abs(p.y2 - p.y1) + p.strokeWidth };
    case "circle":
      return { x: p.cx - p.r, y: p.cy - p.r, width: 2 * p.r, height: 2 * p.r };
    case "path":
      return segmentsBounds([p.segments]) ?? { x: 0, y: 0, width: 0, height: 0 };
  }
}

const ink = (p: Primitive) => (p.kind === "line" || p.kind === "circle" || p.kind === "path" ? p.stroke : p.fill);

/** Content of a primitive apart from where it is. */
function content(p: Primitive, q: (n: number) => number): string {
  switch (p.kind) {
    case "rect":
      return `rect|${p.fill}|${q(p.width)}|${q(p.height)}|${p.underprint ? 1 : 0}`;
    case "text":
      return `text|${p.text}|${p.fill}|${q(p.fontSize)}|${p.font.family}|${p.font.weight}|${p.font.italic}|${p.underline ? 1 : 0}${p.letterSpacing ? `|${q(p.letterSpacing)}` : ""}`;
    case "line":
      return `line|${p.stroke}|${q(p.x2 - p.x1)}|${q(p.y2 - p.y1)}|${q(p.strokeWidth)}`;
    case "circle":
      return `circle|${p.stroke}|${q(p.r)}|${q(p.strokeWidth)}`;
    case "path":
      return `path|${p.stroke}|${q(p.strokeWidth)}|${p.segments.length}`;
  }
}

function anchor(p: Primitive): [number, number] {
  switch (p.kind) {
    case "rect":
      return [p.x, p.y];
    case "text":
      return [p.x, p.baseline];
    case "line":
      return [p.x1, p.y1];
    case "circle":
      return [p.cx, p.cy];
    case "path": {
      const b = primitiveBounds(p);
      return [b.x, b.y];
    }
  }
}

function describe(type: ChangeType, before: Primitive | undefined, after: Primitive | undefined): string {
  const p = (after ?? before)!;
  const what = p.kind === "text" ? `Text "${p.text}"` : `${p.kind[0]!.toUpperCase()}${p.kind.slice(1)} in "${ink(p)}"`;
  if (type === "added") return `${what} added.`;
  if (type === "removed") return `${what} removed.`;
  if (type === "moved") {
    const [x0, y0] = anchor(before!);
    const [x1, y1] = anchor(after!);
    return `${what} moved by ${(x1 - x0).toFixed(2)} mm, ${(y1 - y0).toFixed(2)} mm.`;
  }
  if (before!.kind === "text" && after!.kind === "text" && before!.text !== after!.text) return `Text changed from "${before!.text}" to "${after!.text}".`;
  if (ink(before!) !== ink(after!)) return `${what}: ink changed from "${ink(before!)}" to "${ink(after!)}".`;
  return `${what} changed.`;
}

/**
 * Lists the differences between two display lists. Identical primitives
 * match regardless of order; the rest are paired as "moved" (same content,
 * new position) or "changed" (same place, new content) where possible, and
 * otherwise reported as added or removed.
 */
export function diffDisplayLists(before: readonly Primitive[], after: readonly Primitive[], options: DiffOptions = {}): DisplayChange[] {
  const tol = options.tolerance ?? 0.05;
  const q = (n: number) => Math.round(n / tol);
  const key = (p: Primitive) => {
    const [x, y] = anchor(p);
    return `${content(p, q)}@${q(x)},${q(y)}`;
  };
  // Exact matches, as a multiset.
  const pool = new Map<string, number>();
  for (const p of after) pool.set(key(p), (pool.get(key(p)) ?? 0) + 1);
  const removed: Primitive[] = [];
  for (const p of before) {
    const k = key(p);
    const n = pool.get(k) ?? 0;
    if (n > 0) pool.set(k, n - 1);
    else removed.push(p);
  }
  const added: Primitive[] = [];
  const left = new Map(pool);
  for (const p of after) {
    const k = key(p);
    const n = left.get(k) ?? 0;
    if (n > 0) {
      left.set(k, n - 1);
      added.push(p);
    }
  }

  const changes: DisplayChange[] = [];
  const take = (list: Primitive[], match: (p: Primitive) => boolean) => {
    const i = list.findIndex(match);
    return i < 0 ? undefined : list.splice(i, 1)[0];
  };
  // Same content, different place: moved.
  for (const a of [...added]) {
    const b = take(removed, (r) => content(r, q) === content(a, q));
    if (!b) continue;
    added.splice(added.indexOf(a), 1);
    changes.push({ type: "moved", kind: a.kind, bbox: primitiveBounds(a), before: b, after: a, description: describe("moved", b, a) });
  }
  // Same place and kind, different content: changed.
  for (const a of [...added]) {
    const [ax, ay] = anchor(a);
    const b = take(removed, (r) => {
      const [rx, ry] = anchor(r);
      return r.kind === a.kind && Math.abs(rx - ax) <= tol && Math.abs(ry - ay) <= tol;
    });
    if (!b) continue;
    added.splice(added.indexOf(a), 1);
    changes.push({ type: "changed", kind: a.kind, bbox: primitiveBounds(a), before: b, after: a, description: describe("changed", b, a) });
  }
  for (const a of added) changes.push({ type: "added", kind: a.kind, bbox: primitiveBounds(a), after: a, description: describe("added", undefined, a) });
  for (const b of removed) changes.push({ type: "removed", kind: b.kind, bbox: primitiveBounds(b), before: b, description: describe("removed", b, undefined) });
  return changes;
}

export interface Annotation {
  bbox: Rect;
  /** CSS colour of the outline. */
  color?: string;
  /** Tooltip text. */
  label?: string;
}

const CHANGE_COLORS: Record<ChangeType, string> = { added: "#30a46c", removed: "#e5484d", changed: "#f5a623", moved: "#0090ff" };

/** Turns changes into Artboard `annotations`: green added, red removed, amber changed, blue moved. */
export function changeAnnotations(changes: readonly DisplayChange[]): Annotation[] {
  return changes.map((c) => ({ bbox: c.bbox, color: CHANGE_COLORS[c.type], label: c.description }));
}
