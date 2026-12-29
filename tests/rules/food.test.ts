import { describe, expect, it } from "vitest";
import { euFoodRules, fieldOfVisionRule, minFigureHeightMm, netQuantityHeightRule, parseQuantity, particularsRule, runPreflight } from "../../src/core.js";
import { doc, panel, text } from "../fixtures.js";

const front = panel({ id: "front", name: "front", rect: { x: 4, y: 6, width: 54, height: 68 } });
const back = panel();

describe("eu1169.fieldOfVision", () => {
  it("passes when name and net quantity share a panel or a face", () => {
    const name = text({ id: "front/name", panel: "front", role: "name" });
    const qty = text({ id: "front/qty", panel: "front", role: "netQuantity" });
    expect(fieldOfVisionRule.check(doc([front, back, name, qty]))).toEqual([]);
    const onBack = text({ id: "back/qty", panel: "back", role: "netQuantity" });
    expect(fieldOfVisionRule.check(doc([{ ...front, face: "main" }, { ...back, face: "main" }, name, onBack]))).toEqual([]);
  });

  it("fails when they are on different faces", () => {
    const issues = fieldOfVisionRule.check(
      doc([front, back, text({ id: "front/name", panel: "front", role: "name" }), text({ id: "back/qty", panel: "back", role: "netQuantity" })]),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]!.node).toBe("back/qty");
    expect(issues[0]!.message).toContain('is on face "back", not with "name" on face "front"');
  });

  it("is satisfied by one face carrying every role, even when the name repeats elsewhere", () => {
    const issues = fieldOfVisionRule.check(
      doc([
        front,
        back,
        text({ id: "front/name", panel: "front", role: "name" }),
        text({ id: "front/qty", panel: "front", role: "netQuantity" }),
        text({ id: "back/name", panel: "back", role: "name" }),
      ]),
    );
    expect(issues).toEqual([]);
  });

  it("ignores labels with only one of the roles", () => {
    expect(fieldOfVisionRule.check(doc([back, text({ role: "name" })]))).toEqual([]);
  });
});

describe("eu.netQuantityHeight", () => {
  it("reads quantities from text", () => {
    expect(parseQuantity("Net weight 500 g")).toEqual({ value: 500, unit: "g" });
    expect(parseQuantity("1,5 l")).toEqual({ value: 1.5, unit: "l" });
    expect(parseQuantity("75cl ℮")).toEqual({ value: 75, unit: "cl" });
    expect(parseQuantity("1 000 g")).toEqual({ value: 1000, unit: "g" });
    expect(parseQuantity("no quantity")).toBeUndefined();
  });

  it("uses the Directive 76/211/EEC thresholds", () => {
    expect([50, 51, 200, 201, 1000, 1001].map(minFigureHeightMm)).toEqual([2, 3, 3, 4, 4, 6]);
  });

  it("passes figures that are tall enough and fails short ones with a size suggestion", () => {
    const qty = (figureHeightMm: number, t = "400 g") => text({ role: "netQuantity", text: t, figureHeightMm, fontSizeMm: 5.6 });
    expect(netQuantityHeightRule.check(doc([qty(4.1)]))).toEqual([]);
    const [f] = netQuantityHeightRule.check(doc([qty(3)]));
    expect(f!.message).toContain("needs at least 4 mm");
    expect(f!.fix?.prop).toBe("size");
    expect(netQuantityHeightRule.check(doc([qty(4.1, "1,5 kg")]))[0]!.message).toContain("6 mm");
  });

  it("prefers the declared quantity and warns when there is none", () => {
    expect(netQuantityHeightRule.check(doc([text({ role: "netQuantity", text: "250 g", figureHeightMm: 2.5, quantity: { value: 40, unit: "g" } })]))).toEqual([]);
    expect(netQuantityHeightRule.check(doc([text({ role: "netQuantity", text: "Net weight", figureHeightMm: 2.5 })]))[0]!.level).toBe("warn");
  });
});

describe("eu1169.particulars", () => {
  const roles = (...r: string[]) => r.map((role, i) => text({ id: `t${i}`, role }));

  it("lists missing particulars", () => {
    const issues = particularsRule().check(doc(roles("name", "ingredients", "netQuantity", "useBy")));
    expect(issues.map((i) => i.message)).toEqual(['No text with role "operator".', 'No text with role "nutrition".']);
  });

  it("uses the shorter Art. 16(2) list below 10 cm²", () => {
    expect(particularsRule().check(doc(roles("name", "allergens", "netQuantity", "bestBefore"), {}, { largestSurfaceCm2: 8 }))).toEqual([]);
  });

  it("accepts custom roles and is part of euFoodRules only", () => {
    expect(particularsRule({ roles: ["name"] }).check(doc(roles("name")))).toEqual([]);
    expect(runPreflight(doc(roles("name")), euFoodRules).some((i) => i.rule === "eu1169.particulars")).toBe(true);
    expect(runPreflight(doc(roles("name"))).some((i) => i.rule === "eu1169.particulars")).toBe(false);
  });
});
