import type { InkMap } from "../inks/index.js";

export type Level = "error" | "warn";

/** Axis-aligned rectangle in mm. Origin is the top-left corner of the trim; y grows downwards. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A machine-readable suggestion for resolving an issue: set `prop` on the
 * component identified by the issue's `node` to `value`. Apps can offer it as
 * a one-click fix; the library never changes props itself.
 */
export interface IssueFix {
  /** Human-readable summary, e.g. "Set size to 6.9 pt". */
  description: string;
  /** Component prop to change, e.g. "size", "magnification", "value". */
  prop: string;
  /** New value for the prop. */
  value: string | number | boolean;
}

export interface Issue {
  level: Level;
  /** Rule id, e.g. "eu1169.xHeight". */
  rule: string;
  /** Identifier of the component that caused the issue, e.g. "back/MandatoryText[name]". */
  node: string;
  /** Human-readable message including measured and required values. */
  message: string;
  /** Id of the artboard the issue belongs to. */
  artboard?: string;
  /** Area of the artboard the issue refers to, in mm. */
  bbox?: Rect;
  /** Suggested change that resolves the issue, when one is known. */
  fix?: IssueFix;
}

export interface ArtboardSpec {
  id: string;
  /** Trim size [width, height] in mm. */
  trim: readonly [number, number];
  /** Bleed beyond the trim on every side, in mm. */
  bleed: number;
  /** Safe margin inside the trim on every side, in mm. */
  safe: number;
  /** Area of the largest surface of the package, in cm². Selects the x-height minimum. */
  largestSurfaceCm2?: number;
}

interface NodeBase {
  /** Unique identifier used in issues. */
  id: string;
  /** Component that produced the node, e.g. "MandatoryText". */
  component: string;
  /** Name of the enclosing Panel, if any. */
  panel?: string;
  /** Extent of the printed content, in mm. */
  bbox: Rect;
  /** Names of the inks the node prints with. */
  inks: string[];
  /** Rendered colours that do not match any declared ink. */
  undeclaredColors?: string[];
}

export interface PanelNode extends NodeBase {
  kind: "panel";
  name: string;
  rect: Rect;
  /** Filled background, with its painted extent (which may reach into the bleed). */
  background?: { ink: string; rect: Rect };
  /** Underprint (e.g. white ink on clear film), with its painted extent. */
  underprint?: { ink: string; rect: Rect };
  /** Field of vision the panel belongs to (panels seen together from one viewpoint). Default: the panel name. */
  face?: string;
}

/** A printing die line (Dieline with `print`). */
export interface DielineNode extends NodeBase {
  kind: "dieline";
  /** Number of paths read from the SVG. */
  paths: number;
  /** Why the SVG could not be read, if it could not. */
  error?: string;
}

export interface TextNode extends NodeBase {
  kind: "text";
  /** Text that is legally required; subject to minimum x-height checks. */
  mandatory: boolean;
  role?: string;
  /** Smallest measured x-height across all text runs, in mm. Null when it could not be measured. */
  xHeightMm: number | null;
  /** Font size of the run with the smallest x-height, in mm. */
  fontSizeMm: number | null;
  /** x-height divided by font size for that run. */
  xHeightRatio: number | null;
  /** Description of the font of that run, for messages. */
  font?: string;
  /** How far the content overflows its own box, in mm. */
  overflowMm?: number;
  /** True when the node renders no text. */
  empty?: boolean;
  /** Content items that have no translation for the requested locale. */
  missingTranslations?: string[];
  locale?: string;
  /** The rendered text, lines joined with spaces. */
  text?: string;
  /** Smallest measured height of the figures (digits), in mm. Null when there are digits but no measurement; absent without digits. */
  figureHeightMm?: number | null;
  /** Declared nominal quantity, for net quantity checks. */
  quantity?: { value: number; unit: QuantityUnit };
}

export type QuantityUnit = "g" | "kg" | "ml" | "cl" | "l";

export type BarcodeSymbology = "ean13" | "ean8" | "upca" | "qr" | "datamatrix";

export interface BarcodeNode extends NodeBase {
  kind: "barcode";
  symbology: BarcodeSymbology;
  /** The value as given to the component (for GS1 symbols, the element string). */
  value: string;
  /**
   * Linear symbols: effective magnification (1 = 0.330 mm X). 2D symbols:
   * rendered scale relative to the requested module size.
   */
  magnification: number;
  /** Narrowest module width (linear) or module size (2D), in mm. */
  xDimensionMm: number;
  /** Bars (linear) or the symbol without its quiet zone (2D), in mm. */
  barsRect: Rect;
  /** Quiet zones as reserved by the component (full required width), in mm. 2D symbols have all four sides. */
  quietZones: { left: Rect; right: Rect; top?: Rect; bottom?: Rect };
  /** Height of the data bars as printed, in mm (linear only). */
  barHeightMm?: number;
  /** Full (untruncated) bar height for the measured X-dimension, in mm (linear only). */
  fullBarHeightMm?: number;
  /** The value is a GS1 element string, encoded with FNC1. */
  gs1?: boolean;
  /** Why the value could not be encoded, if it could not. */
  encodeError?: string;
}

export interface LineNode extends NodeBase {
  kind: "line";
  orientation: "horizontal" | "vertical";
  /** Line thickness, in mm. */
  strokeWidthMm: number;
}

/** Node type for consumer-defined components checked by custom rules. */
export interface CustomNode extends NodeBase {
  kind: `custom:${string}`;
  data?: Record<string, unknown>;
}

export type PreflightNode = PanelNode | TextNode | BarcodeNode | LineNode | DielineNode | CustomNode;

/** Everything a rule can inspect. Plain data: rules never touch the DOM. */
export interface PreflightDocument {
  artboard: ArtboardSpec;
  inks: InkMap;
  maxInks?: number;
  /** Total ink limit (C+M+Y+K) in percent, from the InkProvider. */
  maxTotalInk?: number;
  nodes: PreflightNode[];
}

export interface RuleFinding {
  level: Level;
  node: string;
  message: string;
  bbox?: Rect;
  fix?: IssueFix;
}

export interface PreflightRule {
  /** Unique id, used as `Issue.rule`. Namespace custom rules, e.g. "acme.logoSize". */
  id: string;
  description: string;
  check(doc: PreflightDocument): RuleFinding[];
}
