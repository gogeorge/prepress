import { inflateSync } from "node:zlib";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";

export function decodeStream(s: PDFStream): string {
  const raw = s instanceof PDFRawStream ? s.getContents() : (s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents();
  return Buffer.from(s.dict.get(PDFName.of("Filter")) ? inflateSync(raw) : raw).toString("latin1");
}

/** Decoded content of a page and of every Form XObject on it. */
export async function pageContent(pdfBytes: Uint8Array, index = 0) {
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const page = pdf.getPage(index);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => pdf.context.lookup(r) as PDFStream) : [contents as PDFStream];
  const xobjects: Record<string, string> = {};
  const xo = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  for (const [name, ref] of xo?.entries() ?? []) xobjects[name.asString()] = decodeStream(pdf.context.lookup(ref as PDFRef) as PDFStream);
  return { pdf, page, content: streams.map(decodeStream).join("\n"), xobjects };
}

/** Separation names in a resource dictionary's ColorSpace entry, keyed by resource name. */
export function separations(pdf: PDFDocument, resources: PDFDict | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const cs = resources?.lookupMaybe(PDFName.of("ColorSpace"), PDFDict);
  for (const [key, ref] of cs?.entries() ?? []) {
    const arr = pdf.context.lookup(ref as PDFRef) as PDFArray;
    out[key.asString()] = (arr.get(1) as PDFName).decodeText();
  }
  return out;
}
