import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  checkDigitRule,
  encodeDataMatrix,
  encodeLinear,
  encodeQr,
  gs1CheckDigit,
  gs1DataString,
  gs1DigitalLink,
  linearGeometry,
  linearHri,
  moduleSizeRule,
  parseGs1,
  quietZoneRule,
  validateLinear,
  type BarcodeNode,
} from "../src/core.js";
import { Artboard, Barcode } from "../src/index.js";
import { barcode, doc } from "./fixtures.js";
import { decodeLinear, decodeMatrix } from "./helpers/decode.js";

const elements = (s: string) => {
  const p = parseGs1(s);
  if (!p.valid) throw new Error(p.message);
  return p.elements;
};

describe("EAN-8 and UPC-A", () => {
  it("computes and validates check digits", () => {
    expect(gs1CheckDigit("9638507")).toBe(4);
    expect(validateLinear("ean8", "9638507")).toEqual({ valid: true, digits: "96385074" });
    expect(validateLinear("ean8", "96385075")).toMatchObject({ valid: false, reason: "checkDigit", expected: 4 });
    expect(validateLinear("upca", "03600029145")).toEqual({ valid: true, digits: "036000291452" });
    expect(validateLinear("upca", "1234")).toMatchObject({ valid: false, reason: "format" });
  });

  it.each([
    ["ean13", "4006381333931", "EAN_13"],
    ["ean8", "96385074", "EAN_8"],
    ["upca", "036000291452", "UPC_A"],
  ] as const)("encodes %s that ZXing reads", (type, value, format) => {
    const e = encodeLinear(type, value);
    expect(e.modules).toHaveLength(type === "ean8" ? 67 : 95);
    expect(decodeLinear(e.modules, format)).toEqual({ text: value, format });
  });

  it("extends UPC-A's first and last characters like guards", () => {
    const e = encodeLinear("upca", "036000291452");
    const guards = e.bars.filter((b) => b.guard).map((b) => b.x);
    expect(guards.some((x) => x >= 3 && x < 10)).toBe(true);
    expect(guards.some((x) => x >= 85 && x < 92)).toBe(true);
  });

  it("lays out human-readable digits per symbology", () => {
    const upc = linearHri(linearGeometry("upca"), "036000291452");
    expect(upc).toHaveLength(12);
    expect(upc[0]!.scale).toBeLessThan(1);
    expect(upc[11]!.x).toBeGreaterThan(linearGeometry("upca").quietLeft + linearGeometry("upca").barsWidth);
    expect(linearHri(linearGeometry("ean8"), "96385074")).toHaveLength(8);
    expect(linearGeometry("ean8").totalWidth).toBeCloseTo(81 * 0.33);
  });
});

describe("QR Code", () => {
  it.each([
    ["01234567890123456789", "L"],
    ["HTTPS://EXAMPLE.COM/A-1", "Q"],
    ["https://id.gs1.org/01/09506000134352", "M"],
    ["Grüße, 漢字 ✓", "H"],
    ["x".repeat(400), "M"],
  ] as const)("encodes %j at %s and decodes", (text, ecl) => {
    const q = encodeQr(text, { errorCorrection: ecl });
    expect(q.width).toBe(q.version * 4 + 17);
    expect(decodeMatrix(q.modules, "QR_CODE", 4, 3).text).toBe(text);
  });

  it("decodes with every mask", () => {
    // A forced mask can produce finder-like patterns that trip a detector; that is
    // what automatic mask selection avoids. This input decodes with all eight.
    for (let mask = 0; mask < 8; mask++) expect(decodeMatrix(encodeQr("HELLO WORLD", { mask }).modules, "QR_CODE", 4, 3).text).toBe("HELLO WORLD");
  });

  it("reaches version 40", () => {
    const text = "7".repeat(7089);
    const q = encodeQr(text, { errorCorrection: "L" });
    expect(q.version).toBe(40);
    expect(decodeMatrix(q.modules, "QR_CODE", 4, 2).text).toBe(text);
    expect(() => encodeQr("7".repeat(7090), { errorCorrection: "L" })).toThrow(/too long/);
  });

  it("encodes GS1 QR Code with FNC1", () => {
    const data = gs1DataString(elements("(01)09506000134352(10)AB12(17)251231"));
    expect(decodeMatrix(encodeQr(data, { gs1: true }).modules, "QR_CODE", 4, 3).text).toBe("010950600013435210AB12\x1d17251231");
  });
});

describe("Data Matrix", () => {
  it.each([
    ["123456", 10],
    ["Hello, World!", 18],
    ["A".repeat(60), 32],
    ["x".repeat(200), 52],
    ["9".repeat(600), 72],
    ["z".repeat(1000), 120],
    ["y".repeat(1556), 144],
  ] as const)("encodes %j in %i×%i and decodes", (text, size) => {
    const d = encodeDataMatrix(text);
    expect(d.width).toBe(size);
    expect(decodeMatrix(d.modules, "DATA_MATRIX", 2, 3).text).toBe(text);
  });

  it("encodes rectangles and ISO-8859-1 text", () => {
    const r = encodeDataMatrix("ABC", { shape: "rectangle" });
    expect([r.width, r.height]).toEqual([18, 8]);
    expect(decodeMatrix(r.modules, "DATA_MATRIX", 2, 3).text).toBe("ABC");
    expect(decodeMatrix(encodeDataMatrix("é ü ß").modules, "DATA_MATRIX", 2, 3).text).toBe("é ü ß");
    expect(() => encodeDataMatrix("漢")).toThrow(/ECI/);
  });

  it("encodes GS1 DataMatrix with FNC1 first and as separator", () => {
    const data = gs1DataString(elements("(01)09506000134352(10)AB12(17)251231"));
    // ZXing reports FNC1 in first position as a leading GS.
    expect(decodeMatrix(encodeDataMatrix(data, { gs1: true }).modules, "DATA_MATRIX", 2, 3).text).toBe("\x1d010950600013435210AB12\x1d17251231");
  });
});

describe("GS1 element strings and Digital Link", () => {
  it("parses and validates element strings", () => {
    expect(parseGs1("(01)09506000134352(17)251231(10)AB-12")).toMatchObject({ valid: true });
    expect(parseGs1("(01)09506000134353")).toMatchObject({ valid: false, message: expect.stringContaining("check digit") });
    expect(parseGs1("(17)251331")).toMatchObject({ valid: false, message: expect.stringContaining("date") });
    expect(parseGs1("(01)123")).toMatchObject({ valid: false, message: expect.stringContaining("14 characters") });
    expect(parseGs1("0109506000134352")).toMatchObject({ valid: false });
    expect(parseGs1("(310)000500")).toMatchObject({ valid: false, message: expect.stringContaining("four digits") });
    expect(parseGs1("(3103)000500")).toMatchObject({ valid: true });
  });

  it("separates only variable-length fields", () => {
    expect(gs1DataString(elements("(10)AB(01)09506000134352(21)X1(17)251231"))).toBe("10AB\x1d010950600013435221X1\x1d17251231");
  });

  it("builds Digital Link URIs", () => {
    expect(gs1DigitalLink("(01)09506000134352(17)251231(10)AB/12")).toBe("https://id.gs1.org/01/09506000134352/10/AB%2F12?17=251231");
    expect(gs1DigitalLink([{ ai: "01", value: "9506000134352" }], { domain: "https://example.com/" })).toBe("https://example.com/01/09506000134352");
    expect(() => gs1DigitalLink("(10)AB")).toThrow(/GTIN/);
  });
});

describe("2D barcode rules", () => {
  const qr = (over: Partial<BarcodeNode> = {}): BarcodeNode => {
    const x = 0.5, q = 2;
    const bars = { x: 70, y: 20, width: 25 * x, height: 25 * x };
    return {
      ...barcode(),
      id: "back/Barcode[qr]",
      symbology: "qr",
      value: "https://example.com",
      xDimensionMm: x,
      magnification: 1,
      bbox: bars,
      barsRect: bars,
      quietZones: {
        left: { x: bars.x - q, y: bars.y, width: q, height: bars.height },
        right: { x: bars.x + bars.width, y: bars.y, width: q, height: bars.height },
        top: { x: bars.x, y: bars.y - q, width: bars.width, height: q },
        bottom: { x: bars.x, y: bars.y + bars.height, width: bars.width, height: q },
      },
      ...over,
    };
  };

  it("checks module size against the retail range", () => {
    expect(moduleSizeRule().check(doc([qr()]))).toEqual([]);
    const [f] = moduleSizeRule().check(doc([qr({ xDimensionMm: 0.3 })]));
    expect(f!.fix).toMatchObject({ prop: "moduleSize", value: 0.396 });
    expect(moduleSizeRule({ min: 0.25 }).check(doc([qr({ xDimensionMm: 0.3 })]))).toEqual([]);
    expect(moduleSizeRule().check(doc([barcode()]))).toEqual([]); // linear symbols are not checked
  });

  it("checks all four quiet zones of 2D symbols", () => {
    expect(quietZoneRule.check(doc([qr()]))).toEqual([]);
    const tight = qr();
    tight.quietZones.top = { ...tight.quietZones.top!, y: -1 }; // half outside the trim
    expect(quietZoneRule.check(doc([tight]))[0]!.message).toMatch(/^Top quiet zone/);
  });

  it("reports invalid GS1 data and encoding errors", () => {
    expect(checkDigitRule.check(doc([qr({ gs1: true, value: "(01)09506000134353" })]))[0]!.message).toMatch(/check digit/);
    expect(checkDigitRule.check(doc([qr({ encodeError: "Data too long" })]))[0]!.message).toMatch(/too long/);
    expect(checkDigitRule.check(doc([qr({ gs1: true, value: "(01)09506000134352" })]))).toEqual([]);
  });

  it("checks EAN-8 quiet zones with 7X on both sides", () => {
    const b = barcode(2, 40, { symbology: "ean8" });
    b.quietZones.left = { ...b.quietZones.left, width: 7 * b.xDimensionMm };
    expect(quietZoneRule.check(doc([b]))).toEqual([]);
  });
});

describe("Barcode component", () => {
  it("renders every symbology on the server", () => {
    const html = renderToString(
      <Artboard trim={[100, 100]}>
        <Barcode type="ean8" value="9638507" />
        <Barcode type="upca" value="03600029145" />
        <Barcode type="qr" value="https://id.gs1.org/01/09506000134352" moduleSize={0.5} />
        <Barcode type="datamatrix" gs1 value="(01)09506000134352(10)AB12" moduleSize={0.4} />
        <Barcode type="datamatrix" gs1 value="(01)bad" />
      </Artboard>,
    );
    expect(html).toContain('aria-label="EAN-8 9638507"');
    expect(html).toContain('aria-label="UPC-A 03600029145"');
    expect(html).toContain('aria-label="QR Code https://id.gs1.org/01/09506000134352"');
    expect(html).toMatch(/aria-label="Data Matrix \(01\)09506000134352\(10\)AB12" [^>]*width="8mm"/); // 18 + 2 modules × 0.4 mm
    expect(html).toContain('stroke="#e5484d"'); // invalid value: placeholder
  });
});
