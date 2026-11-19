import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { bleedRule, checkDigitRule, runPreflight, xDimensionRule, xHeightRule, type Issue } from "../src/core.js";
import { PreflightPanel } from "../src/index.js";
import { barcode, doc, panel, text } from "./fixtures.js";

describe("issue fixes", () => {
  it("suggests a point size for small text", () => {
    const [f] = xHeightRule.check(doc([text({ xHeightMm: 1.08, xHeightRatio: 0.5 })]));
    expect(f!.fix).toEqual({ description: "Set size to 6.9 pt", prop: "size", value: 6.9 });
  });

  it("suggests the nearest allowed magnification", () => {
    expect(xDimensionRule.check(doc([barcode(66, 40, {}, 0.7)]))[0]!.fix).toMatchObject({ prop: "magnification", value: 0.8 });
    expect(xDimensionRule.check(doc([barcode(66, 40, {}, 2.2)]))[0]!.fix).toMatchObject({ prop: "magnification", value: 2 });
  });

  it("suggests the corrected check digit, but not for malformed values", () => {
    expect(checkDigitRule.check(doc([barcode(66, 40, { value: "4006381333932" })]))[0]!.fix).toMatchObject({ prop: "value", value: "4006381333931" });
    expect(checkDigitRule.check(doc([barcode(66, 40, { value: "12AB" })]))[0]!.fix).toBeUndefined();
  });

  it("suggests extending a background into the bleed", () => {
    const r = { x: 0, y: 0, width: 30, height: 30 };
    const [f] = bleedRule.check(doc([panel({ rect: r, background: { ink: "brand", rect: r } })]));
    expect(f!.fix).toMatchObject({ prop: "bleed", value: true });
  });

  it("carries fixes through runPreflight", () => {
    const issues = runPreflight(doc([text({ xHeightMm: 1, xHeightRatio: 0.5 })]));
    expect(issues[0]!.fix?.prop).toBe("size");
  });

  it("renders a Fix button only with onFix", () => {
    const issue: Issue = { level: "error", rule: "eu1169.xHeight", node: "n", message: "m", fix: { description: "Set size to 7 pt", prop: "size", value: 7 } };
    expect(renderToString(<PreflightPanel issues={[issue]} />)).toContain("Suggested fix:");
    const html = renderToString(<PreflightPanel issues={[issue]} onFix={() => {}} />);
    expect(html).toContain("data-prepress-fix");
    expect(html).toContain("Set size to 7 pt");
  });
});
