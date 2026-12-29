# Changelog

## Unreleased

### Added

- **Spot colours.** Inks can be `{ type: "spot", separation, technical, overprint }`. CMYK export writes Separation colour spaces (`spotsAsProcess` converts them), registration marks in /All, and honours `overprint`.
- **Printing die lines.** `Dieline print` exports the SVG's paths on a technical spot ink (e.g. CutContour), on top and overprinting.
- **White underprint.** `Panel underprint` / `underprintChoke`.
- **Barcodes:** EAN-8, UPC-A, QR Code and Data Matrix, with GS1 data (FNC1) for the 2D symbols. `gs1DigitalLink`, `parseGs1`, `gs1CheckDigit` and the encoders are exported from `core`.
- **PDF/X-4** with `exportPDF(ref, { pdfx: { outputIntent } })`.
- **Multi-page export:** `exportPDF([refA, refB])` and `writePDF([...])`. `ExportResult.pages`.
- **Approval helpers:** `preflightReport`, `formatReport`, report pages in the PDF (`report: true`), `diffDisplayLists`, `changeAnnotations` and the `Artboard annotations` prop.
- **Headless batch checks:** `enableAutomation()` and the new `@crasi/prepress/node` entry (`checkPage`, `checkUrls`).
- **Suggested fixes:** `Issue.fix` (`{ description, prop, value }`) and `PreflightPanel onFix`.
- **`Line`** component for printed rules.
- **Rules:** `print.totalInk`, `print.registration`, `print.lineWidth`, `print.specialInks`, `gs1.contrast`, `gs1.barHeight`, `gs1.moduleSize`, `eu1169.fieldOfVision`, `eu.netQuantityHeight`, and the opt-in `eu1169.particulars` (`euFoodRules`).
- `InkProvider maxTotalInk`, `Panel face`, `MandatoryText quantity`, `Barcode barHeight`.
- CI (typecheck, tests, build, the Next.js example, and a browser end-to-end test).

### Changed

- **More rules are in `defaultRules`.** Labels that passed before can now report issues, and new errors block `exportPDF` with the default `failOn: "error"`. The ones most likely to appear: `gs1.contrast` (coloured or light barcodes), `eu.netQuantityHeight` (net quantity figures too small for the quantity), and the `print.*` warnings. Pass your own `rules` to opt out.
- With `colorMode: "cmyk"`, registration marks use the /All separation instead of DeviceCMYK 100/100/100/100.
- `BarcodeProps` is a union of `LinearBarcodeProps` and `MatrixBarcodeProps`. `BarcodeNode.symbology` covers the new types, and `quietZones` may have `top` and `bottom`.
- `PreflightNode` includes `LineNode` and `DielineNode`; `TextNode` has `text`, `figureHeightMm` and `quantity`. Custom rules that switch on `kind` exhaustively need the new cases.

### Fixed

- Sizes measured in the browser get 0.0001 mm of slack against a minimum. An EAN-13 at exactly 80% on a scaled artboard was reported as too small.
- Upgraded the example's Next.js to 16.4.6 (critical advisories in 16.0.0–16.4.4) and undici (via jsdom) to a patched release.

Print output for files that use only process inks is byte-for-byte unchanged (`tests/golden/`).

## 0.2.2

Consecutive runs on one line in the same style are exported as one text object, so `{label}: {value}` no longer opens in Illustrator as three.

## 0.2.1

- CSS `letter-spacing` is written as PDF character spacing (`Tc`).
- Fonts embedded whole (TTF/OTF) are laid out without contextual substitutions, which had left gaps after hyphens in fonts such as Manrope.

## 0.2.0

PDF for editing in Adobe Illustrator: `exportPDF(ref, { editable: true })`.

## 0.1.0

First release.
