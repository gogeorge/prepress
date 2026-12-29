/**
 * Pure logic with no React and no DOM access: unit conversion, inks, EAN-13
 * encoding, the preflight engine and rules, and the DOM-free export stages.
 * Safe to import from React Server Components and Node.
 */
export { convert, CSS_PX_PER_INCH, formatMm, fromMm, MM_PER_INCH, mmToPt, mmToPx, PT_PER_INCH, ptToMm, pxToMm, round, toMm } from "./units/index.js";
export type { Unit } from "./units/index.js";

export {
  DEFAULT_INKS,
  inkForColor,
  inkPlates,
  isSpot,
  isTechnical,
  isTransparent,
  PAPER,
  PAPER_INK,
  parseColor,
  REGISTRATION,
  REGISTRATION_INK,
  resolveInk,
  separationName,
  totalInk,
  validateInks,
} from "./inks/index.js";
export type { Cmyk, Ink, InkMap, ProcessInk, Rgb, SpotInk } from "./inks/index.js";

export {
  EAN13_BAR_HEIGHT_MM,
  EAN13_GUARD_EXTENSION,
  EAN13_MODULES,
  EAN13_QUIET_LEFT,
  EAN13_QUIET_RIGHT,
  EAN13_TOTAL_HEIGHT_MM,
  EAN13_X_MAX_MM,
  EAN13_X_MIN_MM,
  EAN13_X_NOMINAL_MM,
  ean13CheckDigit,
  ean13Geometry,
  ean13HriPositions,
  encodeEan13,
  validateEan13,
} from "./barcode/ean13.js";
export type { Ean13Bar, Ean13Encoding, Ean13Geometry, Ean13Validation } from "./barcode/ean13.js";
export { encodeLinear, LINEAR_SPECS, linearGeometry, linearHri, validateLinear } from "./barcode/linear.js";
export type { HriDigit, LinearEncoding, LinearGeometry, LinearSpec, LinearSymbology, LinearValidation } from "./barcode/linear.js";
export { gs1CheckDigit, gs1DataString, gs1DigitalLink, isPredefinedLength, parseGs1 } from "./barcode/gs1.js";
export type { DigitalLinkOptions, Gs1Element, Gs1Parse } from "./barcode/gs1.js";
export { encodeQr } from "./barcode/qr.js";
export type { MatrixSymbol, QrCode, QrErrorCorrection, QrOptions } from "./barcode/qr.js";
export { dataMatrixCodewords, encodeDataMatrix, RECTANGULAR_SIZES, SQUARE_SIZES } from "./barcode/datamatrix.js";
export type { DataMatrix, DataMatrixOptions } from "./barcode/datamatrix.js";
export { estimateContrast, PAPER_REFLECTANCE, redReflectance } from "./barcode/contrast.js";
export type { ContrastEstimate } from "./barcode/contrast.js";

export { atLeast, defineRule, PreflightError, runPreflight } from "./preflight/engine.js";
export { bottom, EPSILON_MM, inset, intersect, overhang, rect, right, trimRect, union } from "./preflight/geometry.js";
export {
  BLEED_SLIVER_MM,
  backgroundInkAt,
  barHeightRule,
  bleedRule,
  checkDigitRule,
  contrastRule,
  DEFAULT_MAX_TOTAL_INK,
  defaultRules,
  EU_PARTICULARS,
  EU_SMALL_PACK_PARTICULARS,
  euFoodRules,
  fieldOfVisionRule,
  inkLimitRule,
  lineWidthRule,
  minFigureHeightMm,
  minXHeightMm,
  missingContentRule,
  moduleSizeRule,
  netQuantityHeightRule,
  overflowRule,
  parseQuantity,
  particularsRule,
  quietZoneRule,
  REGISTRATION_LINE_MM,
  REGISTRATION_TEXT_PT,
  registrationRule,
  SAME_FIELD_ROLES,
  safeZoneRule,
  specialInksRule,
  totalInkRule,
  xDimensionRule,
  xHeightRule,
} from "./preflight/rules/index.js";
export type { LineWidthOptions, ModuleSizeOptions, ParticularsOptions } from "./preflight/rules/index.js";
export { createPreflightStore, defaultPreflightStore } from "./preflight/store.js";
export type { PreflightStore } from "./preflight/store.js";
export type {
  ArtboardSpec,
  BarcodeNode,
  BarcodeSymbology,
  CustomNode,
  DielineNode,
  Issue,
  IssueFix,
  Level,
  LineNode,
  PanelNode,
  PreflightDocument,
  PreflightNode,
  PreflightRule,
  QuantityUnit,
  Rect,
  RuleFinding,
  TextNode,
} from "./preflight/types.js";

export { buildMarks, resolveMarks } from "./export/marks.js";
export type { MarksOptions, ResolvedMarks } from "./export/marks.js";
export { applyColorPass, arrangeLayers, cmykColorPass, createCmykColorPass, primitiveInk, rgbColorPass } from "./export/color.js";
export type { CmykColorPassOptions, ColoredPrimitive, ColorPass, DeviceColor } from "./export/color.js";
export { writePDF } from "./export/exportPDF.js";
export { checkOutputProfile, PdfxError } from "./export/pdfx.js";
export type { OutputIntent, PdfxOptions } from "./export/pdfx.js";
export type { ExportPDFOptions, ExportResult, ExportSource, WritePDFOptions, WritePDFPage } from "./export/exportPDF.js";
export type { CirclePrimitive, FontRef, LinePrimitive, PathPrimitive, PathSegment, Primitive, RectPrimitive, TextPrimitive } from "./export/types.js";

export { IDENTITY, multiply, parsePathData, parseTransform, segmentsBounds, svgToSegments, transformSegments, viewBoxMatrix } from "./svg/geometry.js";
export type { Matrix, SvgElementLike } from "./svg/geometry.js";

export { figureHeightRatioOf, registerFont, xHeightRatioOf } from "./measure/fonts.js";
export type { FontSource, LoadedFont } from "./measure/fonts.js";

export { formatReport, preflightReport, reportLines } from "./review/report.js";
export type { PreflightReport } from "./review/report.js";
export { changeAnnotations, diffDisplayLists, primitiveBounds } from "./review/diff.js";
export type { Annotation, ChangeType, DiffOptions, DisplayChange } from "./review/diff.js";
