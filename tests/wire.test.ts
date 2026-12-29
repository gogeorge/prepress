import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, fromWire, toWire } from "../src/automation/wire.js";

describe("automation wire format", () => {
  it("round-trips nested byte arrays through JSON", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    const value = { fonts: [{ family: "Inter", src: big }], pdfx: { outputIntent: { profile: new Uint8Array([1, 2, 3]).buffer, identifier: "X" } }, n: 1 };
    const back = fromWire<typeof value>(JSON.parse(JSON.stringify(toWire(value))));
    expect(back.fonts[0]!.src).toEqual(big);
    expect(back.pdfx.outputIntent.profile).toEqual(new Uint8Array([1, 2, 3]));
    expect(back.n).toBe(1);
    expect(base64ToBytes(bytesToBase64(new Uint8Array([0, 255])))).toEqual(new Uint8Array([0, 255]));
  });
});
