import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { parsePathData, parseTransform, segmentsBounds, svgToSegments, viewBoxMatrix, type PathSegment, type SvgElementLike } from "../src/core.js";

const svg = (markup: string): SvgElementLike => new JSDOM(markup, { contentType: "image/svg+xml" }).window.document.documentElement as unknown as SvgElementLike;

/** Points on cubic segments, sampled, to check curves stay on the intended shape. */
function samples(segs: PathSegment[]): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  let x = 0, y = 0;
  for (const s of segs) {
    if (s.op === "M" || s.op === "L") {
      x = s.x; y = s.y; pts.push([x, y]);
    } else if (s.op === "C") {
      for (let t = 0.25; t <= 1; t += 0.25) {
        const u = 1 - t;
        pts.push([u * u * u * x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x, u * u * u * y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y]);
      }
      x = s.x; y = s.y;
    }
  }
  return pts;
}

describe("parsePathData", () => {
  it("resolves relative, H/V and implicit line-to commands", () => {
    expect(parsePathData("m10 10 5 0 h5 v5 l-10 0z")).toEqual([
      { op: "M", x: 10, y: 10 },
      { op: "L", x: 15, y: 10 },
      { op: "L", x: 20, y: 10 },
      { op: "L", x: 20, y: 15 },
      { op: "L", x: 10, y: 15 },
      { op: "Z" },
    ]);
  });

  it("reflects control points for S and T and converts quadratics", () => {
    const [, c1, c2] = parsePathData("M0 0 C 0 10 10 10 10 0 S 20 -10 20 0");
    expect(c2).toMatchObject({ op: "C", x1: 10, y1: -10 });
    expect(c1).toMatchObject({ op: "C", x: 10, y: 0 });
    const [, q] = parsePathData("M0 0 Q 5 10 10 0") as [PathSegment, Extract<PathSegment, { op: "C" }>];
    expect(q.x1).toBeCloseTo(10 / 3);
    expect(q.y1).toBeCloseTo(20 / 3);
    const t = parsePathData("M0 0 Q 5 10 10 0 T 20 0")[2] as Extract<PathSegment, { op: "C" }>;
    expect(t.x1).toBeCloseTo(40 / 3);
    expect(t.y1).toBeCloseTo(-20 / 3);
  });

  it("converts arcs to curves that stay on the circle, including compact flags", () => {
    const segs = parsePathData("M10 0A10 10 0 1110 20a10 10 0 01 0-20");
    for (const [x, y] of samples(segs)) expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(10, 1);
    expect(segs.at(-1)).toMatchObject({ x: 10, y: 0 });
  });

  it("keeps what parsed before malformed data", () => {
    expect(parsePathData("M0 0 L 10 10 L oops")).toHaveLength(2);
  });
});

describe("transforms and viewBox", () => {
  it("composes transform lists left to right", () => {
    expect(parseTransform("translate(10 5) scale(2)")).toEqual([2, 0, 0, 2, 10, 5]);
    const r = parseTransform("rotate(90 10 10)");
    expect(r[4]).toBeCloseTo(20);
    expect(r[5]).toBeCloseTo(0);
  });

  it("fits the viewBox like an <img>: meet (centred) or none (stretched)", () => {
    const box = { x: 0, y: 0, width: 200, height: 100 };
    expect(viewBoxMatrix(svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"/>'), box)).toEqual([1, 0, 0, 1, 50, 0]);
    expect(viewBoxMatrix(svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"/>'), box)).toEqual([2, 0, 0, 1, 0, 0]);
    expect(viewBoxMatrix(svg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>'), box)).toEqual([10, 0, 0, 10, 0, 0]);
    expect(viewBoxMatrix(svg('<svg xmlns="http://www.w3.org/2000/svg"/>'), box)).toBeNull();
  });
});

describe("svgToSegments", () => {
  it("collects shapes through nested transforms and skips non-geometry", () => {
    const root = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40" preserveAspectRatio="none">
      <defs><rect width="99" height="99"/></defs>
      <g transform="translate(10 0)">
        <rect x="0" y="0" width="20" height="10"/>
        <line x1="0" y1="20" x2="20" y2="20"/>
      </g>
      <polygon points="0,0 5,0 5,5"/>
      <circle cx="50" cy="30" r="5"/>
      <rect x="0" y="0" width="10" height="10" rx="2"/>
      <text>ignored</text>
      <path d="M0 0" display="none"/>
    </svg>`);
    const paths = svgToSegments(root, { x: -3, y: -3, width: 120, height: 80 });
    expect(paths).toHaveLength(5);
    // The first rect: viewBox scale 2, then translate(10) in user space, then the -3 mm offset.
    expect(paths[0]![0]).toEqual({ op: "M", x: 17, y: -3 });
    expect(paths[0]![2]).toEqual({ op: "L", x: 57, y: 17 });
    expect(paths[2]!.at(-1)).toEqual({ op: "Z" });
    const circle = segmentsBounds([paths[3]!])!;
    expect(circle.x).toBeCloseTo(87, 0);
    expect(circle.width).toBeCloseTo(20, 0);
    expect(paths[4]!.some((s) => s.op === "C")).toBe(true); // rounded corners
  });
});
