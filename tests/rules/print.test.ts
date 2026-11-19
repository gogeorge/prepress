import { describe, expect, it } from "vitest";
import { lineWidthRule, registrationRule, totalInkRule, type LineNode } from "../../src/core.js";
import { doc, inks, panel, text } from "../fixtures.js";

const line = (over: Partial<LineNode> = {}): LineNode => ({
  id: "back/Line",
  kind: "line",
  component: "Line",
  panel: "back",
  orientation: "horizontal",
  strokeWidthMm: 0.18,
  bbox: { x: 64, y: 20, width: 40, height: 0.18 },
  inks: ["black"],
  ...over,
});

const richInks = { ...inks, heavy: { cmyk: [80, 70, 70, 100] as const, preview: "#000001" } };

describe("print.totalInk", () => {
  it("passes inks under the limit", () => {
    expect(totalInkRule.check(doc([text({ inks: ["brand"] })]))).toEqual([]);
  });

  it("warns at the assumed 300% and errors against an explicit limit", () => {
    const d = doc([text({ inks: ["heavy"] }), text({ id: "t2", inks: ["heavy"] })], { inks: richInks });
    const issues = totalInkRule.check(d);
    expect(issues).toHaveLength(1); // reported once per ink
    expect(issues[0]!.level).toBe("warn");
    expect(issues[0]!.message).toContain("320%");
    expect(totalInkRule.check({ ...d, maxTotalInk: 280 })[0]!.level).toBe("error");
    expect(totalInkRule.check({ ...d, maxTotalInk: 340 })).toEqual([]);
  });
});

describe("print.registration", () => {
  const small = text({ fontSizeMm: 2.1 }); // ≈ 6 pt

  it("passes small single-plate text and large multi-plate text", () => {
    expect(registrationRule.check(doc([small]))).toEqual([]);
    expect(registrationRule.check(doc([text({ fontSizeMm: 3.5, inks: ["brand"] })]))).toEqual([]);
  });

  it("warns on small multi-plate text", () => {
    const [f] = registrationRule.check(doc([text({ fontSizeMm: 2.1, inks: ["brand"] })]));
    expect(f!.message).toMatch(/2 plates \(M, Y\)/);
  });

  it("warns on small text reversed out of a multi-plate background", () => {
    const r = { x: 62, y: 6, width: 54, height: 68 };
    const d = doc([panel({ background: { ink: "brand", rect: r } }), text({ fontSizeMm: 2.1, inks: ["paper"] })]);
    expect(registrationRule.check(d)[0]!.message).toContain('reversed out of "brand"');
    const onBlack = doc([panel({ background: { ink: "black", rect: r } }), text({ fontSizeMm: 2.1, inks: ["paper"] })]);
    expect(registrationRule.check(onBlack)).toEqual([]);
  });

  it("checks thin lines too", () => {
    expect(registrationRule.check(doc([line({ inks: ["brand"] })]))).toHaveLength(1);
    expect(registrationRule.check(doc([line({ inks: ["brand"], strokeWidthMm: 0.5 })]))).toEqual([]);
  });
});

describe("print.lineWidth", () => {
  const rule = lineWidthRule();
  it("passes lines at or above the minimum", () => {
    expect(rule.check(doc([line()]))).toEqual([]);
  });

  it("warns on hairlines and suggests a thickness", () => {
    const [f] = rule.check(doc([line({ strokeWidthMm: 0.05 })]));
    expect(f!.level).toBe("warn");
    expect(f!.fix).toMatchObject({ prop: "thickness", value: 0.29 });
  });

  it("uses the reversed minimum for paper lines, and accepts custom limits", () => {
    expect(rule.check(doc([line({ inks: ["paper"] })]))).toHaveLength(1);
    const flexo = lineWidthRule({ min: 0.25, level: "error" });
    expect(flexo.check(doc([line()]))[0]!.level).toBe("error");
  });
});
