/**
 * GS1 helpers: check digits, element strings for GS1 DataMatrix and GS1 QR
 * Code, and GS1 Digital Link URIs. Pure: no DOM.
 */

/** GS1 mod-10 check digit for a string of digits (weights 3, 1, 3, … from the right). */
export function gs1CheckDigit(data: string): number {
  if (!/^\d+$/.test(data)) throw new Error(`Expected digits, got "${data}"`);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const d = data.charCodeAt(data.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Application identifiers whose data has a predefined length (GS1 General
 * Specifications, figure 7.8.5-2): no FNC1 separator follows them. Keyed by
 * the first two digits of the AI; the value is the data length.
 */
const PREDEFINED: Record<string, number> = {
  "00": 18, "01": 14, "02": 14, "03": 14, "04": 16,
  "11": 6, "12": 6, "13": 6, "14": 6, "15": 6, "16": 6, "17": 6, "18": 6, "19": 6,
  "20": 2,
  "31": 6, "32": 6, "33": 6, "34": 6, "35": 6, "36": 6,
  "41": 13,
};

/** AIs (by first two digits) whose data is all digits with a check digit. */
const CHECK_DIGIT = new Set(["00", "01", "02", "41"]);
/** Date AIs (YYMMDD; DD may be 00). */
const DATES = new Set(["11", "12", "13", "15", "16", "17"]);
/** AIs that must be all digits. */
const NUMERIC = new Set(["00", "01", "02", "03", "04", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "31", "32", "33", "34", "35", "36", "41"]);
/** GS1 AI encodable character set 82. */
const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]*$/;

export interface Gs1Element {
  ai: string;
  value: string;
}

export type Gs1Parse = { valid: true; elements: Gs1Element[] } | { valid: false; elements: Gs1Element[]; message: string };

/** True when the AI's data has a predefined length, so no FNC1 separator is needed after it. */
export function isPredefinedLength(ai: string): boolean {
  return ai.slice(0, 2) in PREDEFINED;
}

/**
 * Parses a GS1 element string in human-readable form, e.g.
 * "(01)09506000134352(17)251231(10)AB12", and checks lengths, digits, dates
 * and check digits of the common AIs. Unknown AIs (2–4 digits) are accepted
 * with character set 82 and up to 90 characters.
 */
export function parseGs1(input: string): Gs1Parse {
  const elements: Gs1Element[] = [];
  const s = input.trim();
  const re = /\((\d{2,4})\)([^(]*)/gy;
  let m: RegExpExecArray | null;
  let at = 0;
  while ((m = re.exec(s))) {
    elements.push({ ai: m[1]!, value: m[2]! });
    at = re.lastIndex;
  }
  const fail = (message: string): Gs1Parse => ({ valid: false, elements, message });
  if (!elements.length || at !== s.length) return fail(`GS1 element string must look like "(01)09506000134352(10)AB12", got "${input}"`);
  for (const { ai, value } of elements) {
    const p = ai.slice(0, 2);
    if (!value) return fail(`AI (${ai}) has no data`);
    if (!CSET82.test(value)) return fail(`AI (${ai}) data "${value}" has characters outside GS1 character set 82`);
    const fixed = PREDEFINED[p];
    const len = fixed !== undefined && ["31", "32", "33", "34", "35", "36"].includes(p) && ai.length !== 4 ? -1 : fixed;
    if (len === -1) return fail(`AI (${ai}) needs four digits, e.g. (3103)`);
    if (len !== undefined && value.length !== len) return fail(`AI (${ai}) data must be ${len} characters, got ${value.length} ("${value}")`);
    if (len === undefined && value.length > 90) return fail(`AI (${ai}) data is longer than 90 characters`);
    if (NUMERIC.has(p) && !/^\d+$/.test(value)) return fail(`AI (${ai}) data must be digits, got "${value}"`);
    if (CHECK_DIGIT.has(p)) {
      const expected = gs1CheckDigit(value.slice(0, -1));
      if (Number(value.at(-1)) !== expected) return fail(`AI (${ai}) check digit is ${value.at(-1)}, expected ${expected} for ${value.slice(0, -1)}`);
    }
    if (DATES.has(p)) {
      const mm = Number(value.slice(2, 4)), dd = Number(value.slice(4, 6));
      if (mm < 1 || mm > 12 || dd > 31) return fail(`AI (${ai}) date "${value}" is not a valid YYMMDD date`);
    }
  }
  return { valid: true, elements };
}

/**
 * Data characters for a GS1 symbol: AI and data concatenated, with a group
 * separator (`sep`) after every variable-length element except the last.
 */
export function gs1DataString(elements: readonly Gs1Element[], sep = "\x1d"): string {
  return elements.map((e, i) => e.ai + e.value + (i < elements.length - 1 && !isPredefinedLength(e.ai) ? sep : "")).join("");
}

/** Key qualifiers of a GTIN in GS1 Digital Link path order. */
const QUALIFIERS = ["22", "10", "21"];

export interface DigitalLinkOptions {
  /** Domain the URI points to. Default "https://id.gs1.org" (GS1's resolver). Use your own resolver in production. */
  domain?: string;
}

/**
 * Builds a GS1 Digital Link URI for a GTIN, e.g.
 * "https://id.gs1.org/01/09506000134352/10/AB12?17=251231". Accepts an element
 * string or parsed elements; the GTIN (AI 01) is padded to 14 digits.
 */
export function gs1DigitalLink(input: string | readonly Gs1Element[], options: DigitalLinkOptions = {}): string {
  let elements: readonly Gs1Element[];
  if (typeof input === "string") {
    const p = parseGs1(input);
    if (!p.valid) throw new Error(p.message);
    elements = p.elements;
  } else elements = input;
  const gtin = elements.find((e) => e.ai === "01");
  if (!gtin) throw new Error("GS1 Digital Link needs a GTIN (AI 01)");
  const value = gtin.value.padStart(14, "0");
  const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  let uri = `${(options.domain ?? "https://id.gs1.org").replace(/\/+$/, "")}/01/${value}`;
  for (const q of QUALIFIERS) {
    const e = elements.find((x) => x.ai === q);
    if (e) uri += `/${q}/${enc(e.value)}`;
  }
  const rest = elements.filter((e) => e.ai !== "01" && !QUALIFIERS.includes(e.ai));
  if (rest.length) uri += "?" + rest.map((e) => `${e.ai}=${enc(e.value)}`).join("&");
  return uri;
}
