/**
 * PDF/X-4 (ISO 15930-7) support: output intent, XMP metadata and the
 * checks that decide whether a file can claim conformance. Pure: no DOM.
 */

export interface OutputIntent {
  /**
   * ICC output profile of the printing condition (CMYK, output device
   * class "prtr"), e.g. the ECI profile for FOGRA51. Bytes, or a URL fetched
   * at export time.
   */
  profile: Uint8Array | ArrayBuffer | string;
  /** Output condition identifier, e.g. "FOGRA51" or "GRACoL2013_CRPC6". */
  identifier: string;
  /** Human-readable description, e.g. "PSO Coated v3". */
  condition?: string;
  /** Registry for the identifier. Default "http://www.color.org". */
  registry?: string;
  /** Extra information. Default: the condition or identifier. */
  info?: string;
}

export interface PdfxOptions {
  /** Characterised printing condition the file is prepared for. */
  outputIntent: OutputIntent;
}

/** Output intent with the profile loaded and checked. */
export interface ResolvedOutputIntent extends Omit<OutputIntent, "profile"> {
  profile: Uint8Array;
}

const ascii = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

/** Checks that bytes are an ICC profile usable as a PDF/X CMYK output intent; returns a problem, or null. */
export function checkOutputProfile(profile: Uint8Array): string | null {
  if (profile.length < 132 || ascii(profile, 36) !== "acsp") return "the output intent profile is not an ICC profile";
  if (ascii(profile, 16) !== "CMYK") return `the output intent profile's colour space is "${ascii(profile, 16).trim()}", not CMYK`;
  if (ascii(profile, 12) !== "prtr") return `the output intent profile's device class is "${ascii(profile, 12)}", not an output (printer) profile`;
  return null;
}

export async function resolveOutputIntent(intent: OutputIntent): Promise<ResolvedOutputIntent> {
  let profile: Uint8Array;
  if (typeof intent.profile === "string") {
    const res = await fetch(intent.profile);
    if (!res.ok) throw new Error(`PDF/X: could not load the output intent profile from ${intent.profile} (HTTP ${res.status})`);
    profile = new Uint8Array(await res.arrayBuffer());
  } else profile = intent.profile instanceof Uint8Array ? intent.profile : new Uint8Array(intent.profile);
  const problem = checkOutputProfile(profile);
  if (problem) throw new Error(`PDF/X: ${problem}`);
  return { ...intent, profile };
}

/** Thrown when an export asked for PDF/X cannot conform. */
export class PdfxError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`The PDF cannot conform to PDF/X-4: ${problems.join("; ")}`);
    this.name = "PdfxError";
    this.problems = problems;
  }
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** ISO 8601 date as XMP writes it, matching the Info dictionary's dates. */
const xmpDate = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** A stable UUID-shaped id from a string (FNV-1a), so identical exports get identical ids. */
export function stableUuid(seed: string): string {
  let hex = "";
  for (let round = 0; hex.length < 32; round++) {
    let h = 2166136261 ^ round;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
    hex += h.toString(16).padStart(8, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** XMP packet for a PDF/X-4 file. */
export function pdfxXmp(o: { title: string; producer: string; date: Date; documentId: string }): string {
  const d = xmpDate(o.date);
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(o.title)}</rdf:li></rdf:Alt></dc:title>
   <xmp:CreateDate>${d}</xmp:CreateDate>
   <xmp:ModifyDate>${d}</xmp:ModifyDate>
   <xmp:MetadataDate>${d}</xmp:MetadataDate>
   <xmp:CreatorTool>${xml(o.producer)}</xmp:CreatorTool>
   <pdf:Producer>${xml(o.producer)}</pdf:Producer>
   <pdf:Trapped>False</pdf:Trapped>
   <xmpMM:DocumentID>uuid:${o.documentId}</xmpMM:DocumentID>
   <xmpMM:InstanceID>uuid:${o.documentId}</xmpMM:InstanceID>
   <xmpMM:VersionID>1</xmpMM:VersionID>
   <xmpMM:RenditionClass>default</xmpMM:RenditionClass>
   <pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}
