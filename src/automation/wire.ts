/**
 * Values passed between Node and a browser page in `page.evaluate`, which
 * only carries JSON: byte arrays travel as base64. Pure: no DOM.
 */

export interface WireBytes {
  __bytes: string;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const isBytes = (v: unknown): v is WireBytes => typeof v === "object" && v !== null && typeof (v as WireBytes).__bytes === "string";

/** Replaces Uint8Arrays and ArrayBuffers with { __bytes: base64 }, recursively. */
export function toWire(value: unknown): unknown {
  if (value instanceof Uint8Array) return { __bytes: bytesToBase64(value) };
  if (value instanceof ArrayBuffer) return { __bytes: bytesToBase64(new Uint8Array(value)) };
  if (Array.isArray(value)) return value.map(toWire);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toWire(v)]));
  return value;
}

/** Reverses `toWire`. */
export function fromWire<T>(value: unknown): T {
  if (isBytes(value)) return base64ToBytes(value.__bytes) as T;
  if (Array.isArray(value)) return value.map((v) => fromWire(v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromWire(v)])) as T;
  return value as T;
}
