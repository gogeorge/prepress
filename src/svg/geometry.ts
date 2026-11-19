/**
 * SVG geometry to path segments. Pure: works on any element tree with
 * `tagName`, `getAttribute` and `children` (a DOMParser document in the
 * browser, or any XML DOM in Node), and never executes anything in the file.
 *
 * Supports path, rect, line, polyline, polygon, circle and ellipse, nested
 * groups with `transform`, and the root viewBox with preserveAspectRatio.
 * Ignores defs, clip paths, masks, symbols, `use`, text and images.
 */
import type { PathSegment } from "../export/types.js";
import type { Rect } from "../preflight/types.js";

/** Affine matrix [a, b, c, d, e, f], as in SVG and PDF: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m1 × m2: applies m2 first, then m1. */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const numbers = (s: string | null | undefined): number[] => (s ? (s.match(NUMBER) ?? []).map(Number) : []);

/** Parses an SVG `transform` attribute. Unknown functions are ignored. */
export function parseTransform(value: string | null | undefined): Matrix {
  let m: Matrix = IDENTITY;
  if (!value) return m;
  for (const [, fn, args] of value.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const n = numbers(args);
    let t: Matrix = IDENTITY;
    switch (fn) {
      case "matrix":
        if (n.length === 6) t = n as unknown as Matrix;
        break;
      case "translate":
        t = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
        break;
      case "scale":
        t = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
        break;
      case "rotate": {
        const a = ((n[0] ?? 0) * Math.PI) / 180;
        const r: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        const cx = n[1] ?? 0, cy = n[2] ?? 0;
        t = multiply(multiply([1, 0, 0, 1, cx, cy], r), [1, 0, 0, 1, -cx, -cy]);
        break;
      }
      case "skewX":
        t = [1, 0, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        t = [1, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = multiply(m, t);
  }
  return m;
}

/** Converts an SVG arc to cubic Béziers (SVG 1.1 §F.6.5–F.6.6). */
function arcToCubics(
  x1: number, y1: number, rx: number, ry: number, phiDeg: number, largeArc: boolean, sweep: boolean, x2: number, y2: number,
): Array<[number, number, number, number, number, number]> {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / parts;
  const t = (4 / 3) * Math.tan(step / 4);
  const point = (a: number): [number, number] => [cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos];
  const deriv = (a: number): [number, number] => [-rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos];
  const out: Array<[number, number, number, number, number, number]> = [];
  for (let i = 0; i < parts; i++) {
    const a1 = theta1 + i * step, a2 = a1 + step;
    const [px1, py1] = point(a1), [px2, py2] = point(a2);
    const [dx1, dy1] = deriv(a1), [dx2, dy2] = deriv(a2);
    out.push([px1 + t * dx1, py1 + t * dy1, px2 - t * dx2, py2 - t * dy2, px2, py2]);
  }
  // Land exactly on the end point.
  const last = out[out.length - 1]!;
  last[4] = x2;
  last[5] = y2;
  return out;
}

/**
 * Parses SVG path data into absolute M/L/C/Z segments (in the path's own
 * coordinates). Quadratic curves and arcs become cubics; H/V become lines.
 * Parsing stops at the first malformed command, as SVG renderers do.
 */
export function parsePathData(d: string): PathSegment[] {
  const out: PathSegment[] = [];
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  let i = 0;
  let cmd = "";
  let x = 0, y = 0, sx = 0, sy = 0;
  let lastC: [number, number] | null = null; // last cubic control point (for S)
  let lastQ: [number, number] | null = null; // last quadratic control point (for T)
  const isCmd = (t: string | undefined) => t !== undefined && /^[a-zA-Z]$/.test(t);
  const num = (): number => {
    const t = tokens[i];
    if (t === undefined || isCmd(t)) throw new Error("number expected");
    i++;
    return Number(t);
  };
  // Arc flags may be written without separators ("a1 1 0 011 1").
  const flag = (): boolean => {
    const t = tokens[i];
    if (t === undefined || isCmd(t)) throw new Error("flag expected");
    if (t.length > 1 && (t[0] === "0" || t[0] === "1") && !t.startsWith("0.") && !t.startsWith("1.")) {
      tokens[i] = t.slice(1);
      return t[0] === "1";
    }
    i++;
    return t === "1";
  };
  try {
    while (i < tokens.length) {
      if (isCmd(tokens[i])) cmd = tokens[i++]!;
      else if (!cmd) break;
      const rel = cmd === cmd.toLowerCase();
      const ox = rel ? x : 0, oy = rel ? y : 0;
      switch (cmd.toUpperCase()) {
        case "M": {
          x = ox + num(); y = oy + num();
          sx = x; sy = y;
          out.push({ op: "M", x, y });
          cmd = rel ? "l" : "L"; // further pairs are line-tos
          lastC = lastQ = null;
          break;
        }
        case "L":
          x = ox + num(); y = oy + num();
          out.push({ op: "L", x, y });
          lastC = lastQ = null;
          break;
        case "H":
          x = ox + num();
          out.push({ op: "L", x, y });
          lastC = lastQ = null;
          break;
        case "V":
          y = oy + num();
          out.push({ op: "L", x, y });
          lastC = lastQ = null;
          break;
        case "C": {
          const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num();
          x = ox + num(); y = oy + num();
          out.push({ op: "C", x1, y1, x2, y2, x, y });
          lastC = [x2, y2]; lastQ = null;
          break;
        }
        case "S": {
          const x1 = lastC ? 2 * x - lastC[0] : x, y1 = lastC ? 2 * y - lastC[1] : y;
          const x2 = ox + num(), y2 = oy + num();
          x = ox + num(); y = oy + num();
          out.push({ op: "C", x1, y1, x2, y2, x, y });
          lastC = [x2, y2]; lastQ = null;
          break;
        }
        case "Q": {
          const qx = ox + num(), qy = oy + num();
          const nx = ox + num(), ny = oy + num();
          out.push({ op: "C", x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: nx + (2 / 3) * (qx - nx), y2: ny + (2 / 3) * (qy - ny), x: nx, y: ny });
          x = nx; y = ny;
          lastQ = [qx, qy]; lastC = null;
          break;
        }
        case "T": {
          const qx: number = lastQ ? 2 * x - lastQ[0] : x, qy: number = lastQ ? 2 * y - lastQ[1] : y;
          const nx = ox + num(), ny = oy + num();
          out.push({ op: "C", x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: nx + (2 / 3) * (qx - nx), y2: ny + (2 / 3) * (qy - ny), x: nx, y: ny });
          x = nx; y = ny;
          lastQ = [qx, qy]; lastC = null;
          break;
        }
        case "A": {
          const rx = num(), ry = num(), rot = num();
          const large = flag(), sweep = flag();
          const nx = ox + num(), ny = oy + num();
          for (const [x1, y1, x2, y2, ex, ey] of arcToCubics(x, y, rx, ry, rot, large, sweep, nx, ny)) out.push({ op: "C", x1, y1, x2, y2, x: ex, y: ey });
          x = nx; y = ny;
          lastC = lastQ = null;
          break;
        }
        case "Z":
          out.push({ op: "Z" });
          x = sx; y = sy;
          lastC = lastQ = null;
          cmd = "";
          break;
        default:
          throw new Error(`unknown command ${cmd}`);
      }
    }
  } catch {
    // Malformed data: keep what was parsed so far.
  }
  return out;
}

/** Transforms segments by a matrix. */
export function transformSegments(segments: readonly PathSegment[], m: Matrix): PathSegment[] {
  return segments.map((s) => {
    if (s.op === "Z") return s;
    const [x, y] = apply(m, s.x, s.y);
    if (s.op === "C") {
      const [x1, y1] = apply(m, s.x1, s.y1);
      const [x2, y2] = apply(m, s.x2, s.y2);
      return { op: "C", x1, y1, x2, y2, x, y };
    }
    return { op: s.op, x, y };
  });
}

/** Minimal element interface, satisfied by DOM elements from DOMParser and jsdom. */
export interface SvgElementLike {
  readonly tagName: string;
  getAttribute(name: string): string | null;
  readonly children: ArrayLike<SvgElementLike>;
}

const attr = (el: SvgElementLike, name: string) => {
  const v = el.getAttribute(name);
  return v === null ? NaN : parseFloat(v);
};

function shapeSegments(el: SvgElementLike): PathSegment[] {
  const tag = el.tagName.replace(/^.*:/, "").toLowerCase();
  const n = (name: string, fallback = 0) => {
    const v = attr(el, name);
    return Number.isFinite(v) ? v : fallback;
  };
  switch (tag) {
    case "path":
      return parsePathData(el.getAttribute("d") ?? "");
    case "line":
      return [{ op: "M", x: n("x1"), y: n("y1") }, { op: "L", x: n("x2"), y: n("y2") }];
    case "polyline":
    case "polygon": {
      const p = numbers(el.getAttribute("points"));
      const segs: PathSegment[] = [];
      for (let i = 0; i + 1 < p.length; i += 2) segs.push({ op: i === 0 ? "M" : "L", x: p[i]!, y: p[i + 1]! });
      if (tag === "polygon" && segs.length) segs.push({ op: "Z" });
      return segs;
    }
    case "rect": {
      const x = n("x"), y = n("y"), w = n("width"), h = n("height");
      if (!(w > 0 && h > 0)) return [];
      let rx = attr(el, "rx"), ry = attr(el, "ry");
      if (!Number.isFinite(rx)) rx = Number.isFinite(ry) ? ry : 0;
      if (!Number.isFinite(ry)) ry = rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return [{ op: "M", x, y }, { op: "L", x: x + w, y }, { op: "L", x: x + w, y: y + h }, { op: "L", x, y: y + h }, { op: "Z" }];
      return parsePathData(
        `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`,
      );
    }
    case "circle":
    case "ellipse": {
      const cx = n("cx"), cy = n("cy");
      const rx = tag === "circle" ? n("r") : n("rx");
      const ry = tag === "circle" ? n("r") : n("ry");
      if (!(rx > 0 && ry > 0)) return [];
      return parsePathData(`M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`);
    }
    default:
      return [];
  }
}

const SKIP = new Set(["defs", "clippath", "mask", "symbol", "use", "text", "image", "pattern", "marker", "style", "script", "foreignobject", "metadata", "title", "desc"]);

/**
 * Maps the root viewBox onto `box` (in the target units), honouring
 * preserveAspectRatio the way an <img> of the file would be drawn.
 */
export function viewBoxMatrix(root: SvgElementLike, box: Rect): Matrix | null {
  let vb = numbers(root.getAttribute("viewBox"));
  if (vb.length !== 4) {
    const w = attr(root, "width"), h = attr(root, "height");
    if (!(w > 0 && h > 0)) return null;
    vb = [0, 0, w, h];
  }
  const [vx, vy, vw, vh] = vb as [number, number, number, number];
  if (!(vw > 0 && vh > 0)) return null;
  const par = (root.getAttribute("preserveAspectRatio") ?? "xMidYMid meet").trim();
  let sx = box.width / vw, sy = box.height / vh;
  let tx = box.x - vx * sx, ty = box.y - vy * sy;
  if (!/^none\b/.test(par)) {
    const [align = "xMidYMid", mode = "meet"] = par.split(/\s+/);
    const s = mode === "slice" ? Math.max(sx, sy) : Math.min(sx, sy);
    const fx = /xMin/.test(align) ? 0 : /xMax/.test(align) ? 1 : 0.5;
    const fy = /YMin/.test(align) ? 0 : /YMax/.test(align) ? 1 : 0.5;
    sx = sy = s;
    tx = box.x + (box.width - vw * s) * fx - vx * s;
    ty = box.y + (box.height - vh * s) * fy - vy * s;
  }
  return [sx, 0, 0, sy, tx, ty];
}

/**
 * Every drawable shape under `root`, as one segment list per shape, mapped
 * into `box` through the viewBox and the elements' transforms.
 */
export function svgToSegments(root: SvgElementLike, box: Rect): PathSegment[][] {
  const base = viewBoxMatrix(root, box);
  if (!base) return [];
  const out: PathSegment[][] = [];
  const walk = (el: SvgElementLike, m: Matrix) => {
    const tag = el.tagName.replace(/^.*:/, "").toLowerCase();
    if (SKIP.has(tag)) return;
    if (el.getAttribute("display") === "none") return;
    const local = el === root ? m : multiply(m, parseTransform(el.getAttribute("transform")));
    const segs = shapeSegments(el);
    if (segs.length) out.push(transformSegments(segs, local));
    for (let i = 0; i < el.children.length; i++) walk(el.children[i]!, local);
  };
  walk(root, base);
  return out;
}

/** Bounding box of the segments' end and control points (a safe over-estimate for curves). */
export function segmentsBounds(paths: readonly PathSegment[][]): Rect | null {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const add = (x: number, y: number) => {
    x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y);
  };
  for (const p of paths)
    for (const s of p) {
      if (s.op === "Z") continue;
      add(s.x, s.y);
      if (s.op === "C") {
        add(s.x1, s.y1);
        add(s.x2, s.y2);
      }
    }
  return x1 === Infinity ? null : { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
