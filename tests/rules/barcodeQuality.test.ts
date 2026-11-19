import { describe, expect, it } from "vitest";
import { barHeightRule, contrastRule, EAN13_BAR_HEIGHT_MM, estimateContrast } from "../../src/core.js";
import { barcode, doc, inks, panel } from "../fixtures.js";

const more = {
  ...inks,
  navy: { cmyk: [100, 70, 0, 30] as const, preview: "#003366" },
  grey: { cmyk: [0, 0, 0, 60] as const, preview: "#999999" },
};

describe("estimateContrast", () => {
  it("rates black on white as grade A and red bars as F", () => {
    expect(estimateContrast("black", "paper", inks).grade).toBe(4);
    expect(estimateContrast("brand", "paper", inks).grade).toBe(0);
  });

  it("treats a red background as light, as a red-light scanner does", () => {
    expect(estimateContrast("black", "brand", inks).grade).toBeGreaterThanOrEqual(3);
  });

  it("accounts for a coloured substrate declared as the paper ink", () => {
    const kraft = { ...inks, paper: { cmyk: [0, 30, 60, 35] as const, preview: "#b08850" } };
    expect(estimateContrast("black", "paper", kraft).symbolContrast).toBeLessThan(estimateContrast("black", "paper", inks).symbolContrast);
  });
});

describe("gs1.contrast", () => {
  it("passes black and navy bars on paper", () => {
    expect(contrastRule.check(doc([barcode()]))).toEqual([]);
    expect(contrastRule.check(doc([barcode(66, 40, { inks: ["navy"] })], { inks: more }))).toEqual([]);
  });

  it("fails red bars", () => {
    const [f] = contrastRule.check(doc([barcode(66, 40, { inks: ["brand"] })]));
    expect(f!.level).toBe("error");
    expect(f!.message).toMatch(/grade F/);
  });

  it("fails reversed barcodes", () => {
    const r = { x: 62, y: 6, width: 54, height: 68 };
    const [f] = contrastRule.check(doc([panel({ background: { ink: "black", rect: r } }), barcode(66, 40, { inks: ["paper"] })]));
    expect(f!.message).toMatch(/not darker/);
  });

  it("warns at grade C", () => {
    const [f] = contrastRule.check(doc([barcode(66, 40, { inks: ["grey"] })], { inks: more }));
    expect(f!.level).toBe("warn");
  });
});

describe("gs1.barHeight", () => {
  it("passes full-height bars and nodes without height data", () => {
    const full = EAN13_BAR_HEIGHT_MM * 0.9;
    expect(barHeightRule.check(doc([barcode(66, 40, { barHeightMm: full, fullBarHeightMm: full })]))).toEqual([]);
    expect(barHeightRule.check(doc([barcode()]))).toEqual([]);
  });

  it("warns on truncated bars", () => {
    const full = EAN13_BAR_HEIGHT_MM * 0.9;
    const [f] = barHeightRule.check(doc([barcode(66, 40, { barHeightMm: full / 2, fullBarHeightMm: full })]));
    expect(f!.level).toBe("warn");
    expect(f!.message).toContain("50%");
  });
});
