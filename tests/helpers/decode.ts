import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from "@zxing/library";

/** Renders dark modules (row-major) to a grey bitmap with a quiet zone and decodes it with ZXing. */
export function decodeMatrix(modules: boolean[][], format: "QR_CODE" | "DATA_MATRIX", quiet = 4, scale = 4) {
  const h = modules.length, w = modules[0]!.length;
  const W = (w + 2 * quiet) * scale, H = (h + 2 * quiet) * scale;
  const lum = new Uint8ClampedArray(W * H).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (modules[y]![x])
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++) lum[((y + quiet) * scale + dy) * W + (x + quiet) * scale + dx] = 0;
  return decode(lum, W, H, BarcodeFormat[format]);
}

/** Renders a module string ("1" = bar) as a linear barcode bitmap and decodes it. */
export function decodeLinear(modules: string, format: "EAN_13" | "EAN_8" | "UPC_A", quiet = 12, scale = 3, height = 60) {
  const W = (modules.length + 2 * quiet) * scale;
  const lum = new Uint8ClampedArray(W * height).fill(255);
  for (let i = 0; i < modules.length; i++)
    if (modules[i] === "1")
      for (let y = 0; y < height; y++) for (let dx = 0; dx < scale; dx++) lum[y * W + (i + quiet) * scale + dx] = 0;
  return decode(lum, W, height, BarcodeFormat[format]);
}

function decode(lum: Uint8ClampedArray, w: number, h: number, format: BarcodeFormat) {
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [format]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  const result = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, w, h))), hints);
  return { text: result.getText(), format: BarcodeFormat[result.getBarcodeFormat()] };
}
