# @crasi/prepress

React components for building print-ready labels and packaging artwork in the browser. You work in millimetres, inks and regulations instead of pixels, hex codes and viewports. A preflight engine reports production and compliance problems before a file reaches a printer, and `exportPDF()` writes a vector PDF with crop and registration marks, spot colour separations and, on request, PDF/X-4.

It is a library, not an app. It is meant for developers building their own tools: internal label managers, web-to-print storefronts, artwork approval portals.

> **Preflight assists review. It is not legal or regulatory sign-off.** The checks catch common production and labelling mistakes, but they do not cover every requirement of any regulation, and a passing preflight does not mean a label is compliant. A qualified person must still review every label before it is printed or sold.

## Installation

```bash
npm install @crasi/prepress
```

`react` and `react-dom` 18 or 19 are peer dependencies. `pdf-lib` and `@pdf-lib/fontkit` are installed as dependencies and loaded on demand (only when you export or register a font file).

No CSS framework is required; components use inline styles.

## Example

```jsx
"use client";
import {
  Artboard, Dieline, Panel, InkProvider,
  MandatoryText, DeclarationList, Barcode,
  usePreflight, PreflightPanel,
} from "@crasi/prepress";

const inks = {
  black: { cmyk: [0, 0, 0, 100], preview: "#000000" },
  brand: { cmyk: [0, 90, 80, 5], preview: "#d42a2a" },
};

export function Label({ product, locale }) {
  const { issues } = usePreflight();
  return (
    <InkProvider inks={inks} maxInks={2}>
      <Artboard trim={[120, 80]} bleed={3} safe={4} unit="mm" largestSurfaceCm2={96}>
        <Dieline src="/dies/flowpack.svg" />
        <Panel name="back" x={62} y={6} width={54} height={68}>
          <MandatoryText role="name" ink="black">{product.name[locale]}</MandatoryText>
          <DeclarationList items={product.ingredients} locale={locale} preset="ingredients" highlightStyle="bold" fit="shrink" />
          <Barcode type="ean13" value={product.gtin} magnification={0.9} ink="black" />
        </Panel>
      </Artboard>
      <PreflightPanel issues={issues} />
    </InkProvider>
  );
}
```

Exporting:

```jsx
import { useRef } from "react";
import { exportPDF, downloadPDF, PreflightError } from "@crasi/prepress";

const ref = useRef(null); // <Artboard ref={ref} ...>

try {
  const result = await exportPDF(ref, { marks: true, failOn: "error" });
  downloadPDF(result, "label.pdf");
} catch (e) {
  if (e instanceof PreflightError) console.table(e.issues);
}
```

A complete Next.js App Router example lives in [`examples/next-app`](examples/next-app): one label in English and German, a deliberate preflight error, and PDF export.

```bash
npm install && npm run build && npm run dev --workspace prepress-next-example
```

## Concepts

- **Units.** All geometry is in millimetres internally. `Artboard` accepts `unit="mm" | "pt" | "in"` for its own and its panels' geometry. Font sizes are always in points.
- **Coordinates.** The origin is the top-left corner of the trim. Bleed extends into negative coordinates.
- **Inks.** Every colour is a named ink declared on `InkProvider`. Components take ink names, never raw colours. Inks are process (CMYK) builds or spot inks (their own plate). The reserved ink `paper` means "no ink" (knocked-out text) and does not count towards `maxInks`.
- **Next.js.** Components that measure the DOM are client components (`"use client"`). Nothing touches `window` or `document` at import time. Pure logic is available from `@crasi/prepress/core`, which has no React or DOM dependency and is safe in server components and Node. `@crasi/prepress/node` runs preflight and export headlessly through a browser page (see [Batch checks](#batch-checks-in-a-headless-browser)).

## Components

### `InkProvider`

Declares the inks the artwork may use.

| Prop | Type | Default | Description |
|---|---|---|---|
| `inks` | `Record<string, Ink>` | required | Allowed inks, see below. |
| `maxInks` | `number` | none | Maximum number of distinct inks used. Checked by `inkLimit`. Technical inks (die lines) do not count. |
| `maxTotalInk` | `number` | none | Total ink limit (C+M+Y+K) for any ink, in percent. Checked by `print.totalInk`, which assumes 300% when unset. |
| `defaultInk` | `string` | first declared ink | Ink for components without an `ink` prop. |
| `children` | `ReactNode` | | |

Without an `InkProvider`, components use a single `black` ink.

```ts
type Ink = {
  cmyk: [c, m, y, k];   // 0–100. For spot inks: the alternate used for proofs and process conversion
  preview: string;      // on-screen colour (hex)
  label?: string;
  overprint?: boolean;  // print over the inks beneath instead of knocking them out (CMYK output only)
} & (
  | { type?: "process" }
  | { type: "spot"; separation?: string; technical?: boolean }
);

const inks = {
  black: { cmyk: [0, 0, 0, 100], preview: "#000000", overprint: true },
  pms485: { type: "spot", separation: "PANTONE 485 C", cmyk: [0, 95, 100, 0], preview: "#da291c" },
  white: { type: "spot", separation: "White", cmyk: [0, 0, 0, 0], preview: "#ffffff" },
  dieline: { type: "spot", separation: "CutContour", cmyk: [0, 100, 0, 0], preview: "#ff00ff", technical: true, overprint: true },
};
```

A spot ink is its own plate: in CMYK export it becomes a Separation colour space named `separation` (default: the ink's key), with its CMYK build as the alternate. `technical: true` marks a non-printing ink such as a cutting die: it is exported on its own separation but never counted as a printing ink, and content in it is reported by `print.specialInks`. To describe a non-white substrate (kraft board, coloured film) for barcode contrast checks, declare `paper` with a CMYK build that matches it.

### `Artboard`

Root canvas. Renders the bleed area, trim, and guides; measures its content; runs preflight; publishes issues.

| Prop | Type | Default | Description |
|---|---|---|---|
| `trim` | `[width, height]` | required | Trim size in `unit`. |
| `bleed` | `number` | `3` mm | Bleed on every side, in `unit`. |
| `safe` | `number` | `3` mm | Safe margin inside the trim, in `unit`. |
| `unit` | `"mm" \| "pt" \| "in"` | `"mm"` | Unit for `trim`, `bleed`, `safe` and `Panel` geometry. |
| `largestSurfaceCm2` | `number` | none | Area of the package's largest surface. Below 80 cm² the x-height minimum is 0.9 mm instead of 1.2 mm. When unset, 1.2 mm is assumed. |
| `id` | `string` | generated | Identifies the artboard in issues and in `usePreflight({ artboard })`. |
| `zoom` | `number` | `1` | On-screen magnification. `1` renders at CSS millimetres. Does not affect measurements. |
| `guides` | `boolean` | `true` | Show bleed (red dashed), trim (black) and safe-zone (blue dashed) guides. The bleed area is shaded. |
| `showIssues` | `boolean` | `true` | Outline areas with issues (red for errors, amber for warnings). |
| `rules` | `PreflightRule[]` | `defaultRules` | Rules to run. |
| `store` | `PreflightStore` | shared store | Where issues are published. |
| `onPreflight` | `(issues: Issue[]) => void` | | Called when the set of issues changes. |
| `annotations` | `Annotation[]` | | Non-printing outlines (`{ bbox, color?, label? }`, mm), e.g. from `changeAnnotations(diffDisplayLists(...))`. |
| `className`, `style` | | | Applied to the outer element. Set `fontFamily` here to style all text. |
| `ref` | `Ref<ArtboardHandle>` | | Pass to `exportPDF`. |

`ArtboardHandle` exposes `id`, `spec` (trim/bleed/safe in mm), `inks`, `maxInks`, `element`, `flush()` (wait for fonts, measure and run preflight now) and `paint()` (the vector display list).

### `Dieline`

Overlays an SVG dieline. By default it is a non-printing screen guide: never measured, preflighted or exported. With `print`, it is also exported as vector paths in a spot ink.

| Prop | Type | Default | Description |
|---|---|---|---|
| `src` | `string` | required | SVG URL. Loaded as an `<img>`, so scripts inside the file never run. |
| `visible` | `boolean` | `true` | Toggle on-screen display. |
| `area` | `"trim" \| "bleed"` | `"trim"` | Box the SVG's viewBox is stretched over. |
| `opacity` | `number` | `0.9` | On-screen opacity. |
| `print` | `boolean` | `false` | Export the die line. The SVG is fetched and parsed as data (nothing in it runs): `path`, `rect`, `line`, `polyline`, `polygon`, `circle` and `ellipse`, nested `transform`s, `viewBox` and `preserveAspectRatio`. |
| `ink` | `string` | `"dieline"` | Ink for the printed die line. Declare it as `{ type: "spot", technical: true, overprint: true }`. |
| `strokeWidth` | `number` | `0.25` | Stroke width of the printed die line, in points. |
| `className`, `style` | | | |

With `colorMode: "cmyk"`, the die line is written on its own separation, on top of the artwork and overprinting, so it never knocks out the art beneath. `exportPDF` waits for the SVG to load.

### `Panel`

A positioned region of the artboard. Children are laid out in a flex column.

| Prop | Type | Default | Description |
|---|---|---|---|
| `name` | `string` | required | Prefixes the identifiers of its contents in issues (`back/Barcode`). |
| `x`, `y`, `width`, `height` | `number` | required | Geometry in the artboard's `unit`, relative to the trim's top-left. |
| `background` | `string` (ink) | none | Fill the panel with an ink. |
| `bleed` | `boolean` | `false` | Extend the background into the bleed on every side where the panel touches the trim edge. |
| `underprint` | `string` (ink) | none | Ink printed under the panel, e.g. a spot `"white"` on clear or metallic film. Covers the background (or the panel). With separations it is exported on top, set to overprint, as RIPs expect. |
| `underprintChoke` | `number` | `0` | Shrinks the underprint on every side so it hides under the artwork, in the artboard's `unit`. |
| `face` | `string` | the panel name | Field of vision: give panels seen together (front and top flap) the same face. Used by `eu1169.fieldOfVision`. |
| `padding` | `number` | `0` | Inner padding, in the artboard's `unit`. |
| `gap` | `number` | `0` | Gap between children, in the artboard's `unit`. |
| `className`, `style` | | | `style` can override the flex layout. |

Panels do not clip their content. Anything that overflows is visible on screen, is exported, and is reported by `layout.overflow`.

### `MandatoryText`

Text that must meet the legal minimum x-height.

| Prop | Type | Default | Description |
|---|---|---|---|
| `children` | `ReactNode` | | The text. Nested elements are fine; every run is measured. |
| `role` | `string` | none | What the text is (`"name"`, `"netQuantity"`, `"storage"`...). Appears in issue identifiers. |
| `ink` | `string` | provider default | Ink name. |
| `size` | `number` | `9` | Font size in points. |
| `weight` | `number` | `400` | Font weight. |
| `fontFamily` | `string` | inherited | CSS font family. |
| `align` | `"left" \| "center" \| "right"` | | Text alignment. |
| `lineHeight` | `number` | `1.2` | Multiple of the font size. |
| `as` | `"div" \| "p" \| "span" \| "h1"`–`"h6"` | `"div"` | Element to render. |
| `lang` | `string` | | Language, for hyphenation and case mapping. |
| `quantity` | `{ value: number; unit: "g" \| "kg" \| "ml" \| "cl" \| "l" }` | read from the text | Nominal quantity, for `role="netQuantity"`: sets the minimum height of the figures (`eu.netQuantityHeight`). |
| `name` | `string` | derived | Overrides the identifier in issues. |
| `className`, `style` | | | |

The x-height is measured from the font, not inferred from the font size: from the font file when it is registered with `registerFont`, otherwise from the rendered `x` glyph. Issue messages say which source was used.

### `DeclarationList`

A localised list of declared components: food or cosmetic ingredients, textile fibre composition, detergent components and similar. Highlighted items (allergens, substances of concern) are emphasised.

| Prop | Type | Default | Description |
|---|---|---|---|
| `items` | `DeclarationItem[]` | required | See below. |
| `locale` | `string` | required | Locale to render (`"de"`, `"de-AT"`...). Falls back from region to language. |
| `fallbackLocale` | `string` | first available | Used when an item has no translation. Missing translations are still reported by `content.missing`. |
| `preset` | `"ingredients" \| "composition" \| "none"` | `"none"` | Localised heading for the 24 EU languages ("Ingredients:", "Zusammensetzung:"...). Review the defaults for your product. |
| `heading` | `LocalizedString \| false` | from preset | Custom heading, or `false` for none. |
| `highlightStyle` | `"bold" \| "uppercase" \| "underline" \| "bold-uppercase"` | `"bold"` | How highlighted items are emphasised. |
| `fit` | `"none" \| "shrink"` | `"none"` | `"shrink"` fills the remaining height of the panel and reduces the font size until the list fits, never below the legal minimum x-height (or `minSize`). If it still does not fit, `layout.overflow` reports it. |
| `size` | `number` | `8` | Font size in points. |
| `minSize` | `number` | | Smallest size for `fit="shrink"`, in points. The legal minimum always applies too. |
| `ink` | `string` | provider default | Ink name. |
| `fontFamily`, `lineHeight` | | inherited, `1.2` | |
| `separator` | `string` | `", "` | Between items. |
| `terminator` | `string` | `"."` | After the last item. |
| `mandatory` | `boolean` | `true` | Subject to the x-height rule. |
| `role` | `string` | preset or `"list"` | Used in issue identifiers. |
| `name` | `string` | derived | Overrides the identifier in issues. |
| `className`, `style` | | | |

```ts
type LocalizedString = string | Record<string, string>;

interface DeclarationItem {
  name: LocalizedString;
  highlight?: boolean | LocalizedString; // true, or the part of the name to emphasise
  percent?: number;                      // printed after the name, formatted for the locale
  children?: DeclarationItem[];          // compound item, printed in parentheses
}
```

```jsx
<DeclarationList
  locale="de"
  preset="ingredients"
  items={[
    { name: { en: "Sugar", de: "Zucker" } },
    { name: { en: "Skimmed milk powder", de: "Magermilchpulver" }, highlight: { en: "milk", de: "milch" } },
  ]}
/>
// Zutaten: Zucker, Mager**milch**pulver.

<DeclarationList locale="en" preset="composition" mandatory={false}
  items={[{ name: "Cotton", percent: 80 }, { name: "Polyester", percent: 20 }]} />
// Composition: Cotton 80%, Polyester 20%.
```

### `Line`

A printed rule (divider), exported as a vector rectangle. Checked by `print.lineWidth` and `print.registration`.

| Prop | Type | Default | Description |
|---|---|---|---|
| `orientation` | `"horizontal" \| "vertical"` | `"horizontal"` | |
| `length` | `number` | container width/height | In the artboard's `unit`. |
| `thickness` | `number` | `0.5` | In points. |
| `ink` | `string` | provider default | |
| `name`, `className`, `style` | | | |

### `Barcode`

EAN-13, EAN-8, UPC-A, QR Code and Data Matrix, rendered as SVG with their quiet zones reserved. QR Code and Data Matrix can carry GS1 data.

Linear symbols (`type="ean13" | "ean8" | "upca"`):

| Prop | Type | Default | Description |
|---|---|---|---|
| `value` | `string` | required | Digits, with or without the check digit (EAN-13: 12/13, EAN-8: 7/8, UPC-A: 11/12). |
| `magnification` | `number` | `1` | 1 = 100% = 0.330 mm X-dimension. GS1 allows 0.8–2.0. |
| `barHeight` | `number` | full height | Bar height in the artboard's `unit`. Less than the full height truncates the symbol (`gs1.barHeight`). |
| `showDigits` | `boolean` | `true` | Print the human-readable digits (UPC-A prints the outer digits smaller, outside the bars). |
| `digitFont` | `string` | OCR-B / monospace stack | Font for the digits. |

2D symbols (`type="qr" | "datamatrix"`):

| Prop | Type | Default | Description |
|---|---|---|---|
| `value` | `string` | required | Text to encode. With `gs1`, a GS1 element string such as `"(01)09506000134352(17)251231(10)AB12"`. |
| `gs1` | `boolean` | `false` | Encode as GS1 QR Code / GS1 DataMatrix: FNC1 first, separators after variable-length fields. The element string is validated (lengths, digits, dates, check digits). |
| `moduleSize` | `number` | `0.5` | Module (X) size in mm. |
| `errorCorrection` | `"L" \| "M" \| "Q" \| "H"` | `"M"` | QR Code only. |
| `shape` | `"square" \| "rectangle"` | `"square"` | Data Matrix only. |

Both take `ink`, `name`, `className` and `style`. The X-dimension is measured from the rendered size, so CSS scaling (including vertical squashing) is detected.

```jsx
import { Barcode, gs1DigitalLink } from "@crasi/prepress";

<Barcode type="upca" value="03600029145" />
<Barcode type="qr" value={gs1DigitalLink("(01)09506000134352(10)AB12")} moduleSize={0.5} />
<Barcode type="datamatrix" gs1 value="(01)09506000134352(17)251231(10)AB12" moduleSize={0.4} />
```

`gs1DigitalLink(elements, { domain })` builds a GS1 Digital Link URI (`https://id.gs1.org/01/09506000134352/10/AB12`), for QR Codes that work at the checkout and on phones. Use your own resolver domain in production. `parseGs1`, `gs1DataString` and `gs1CheckDigit` are exported from `core`, as are the encoders (`encodeLinear`, `encodeQr`, `encodeDataMatrix`) for use outside React.

### `PreflightPanel`

Lists issues, errors first.

| Prop | Type | Default | Description |
|---|---|---|---|
| `issues` | `Issue[]` | required | Usually from `usePreflight()`. |
| `title` | `ReactNode` | `"Preflight"` | Heading. |
| `emptyMessage` | `ReactNode` | `"No issues found."` | Shown when there are no issues. |
| `showArtboard` | `boolean` | `false` | Prefix issues with their artboard id. |
| `onSelect` | `(issue: Issue) => void` | | Makes issues clickable. |
| `onFix` | `(issue: Issue & { fix }) => void` | | Shows a **Fix** button on issues with a suggested fix. Without it, the suggestion is shown as text. |
| `className`, `style` | | | |

## Hooks and functions

### `usePreflight(options?)`

Returns `{ issues, errors, warnings, ok }`. Works anywhere in the tree, including above the `Artboard` and `InkProvider`. Options:

- `artboard`: only issues from the artboard with this `id` (use this when a page shows several labels).
- `store`: read from a custom store created with `createPreflightStore()`.

Issues appear after the artboard has been measured in the browser; during server rendering the list is empty.

### `exportPDF(ref | ref[], options?)`

Exports a mounted artboard, or several as one PDF with a page each (each page keeps its own size, boxes and marks; fonts and separations are shared). Returns `Promise<ExportResult>`.

Pipeline: **render** (vector display list measured from the DOM) → **marks** → **colour pass** → **write**.

| Option | Type | Default | Description |
|---|---|---|---|
| `failOn` | `"error" \| "warn" \| "never"` | `"error"` | Reject with a `PreflightError` (carrying `issues`) when preflight has issues at or above this level. |
| `marks` | `boolean \| { crop?, registration?, offset?, length?, strokeWidth? }` | `true` | Crop and registration marks, drawn as vectors outside the bleed. Offset defaults to bleed + 1 mm, length to 5 mm. `false` gives a page of trim + bleed. |
| `colorMode` | `"rgb" \| "cmyk"` | `"rgb"` (`"cmyk"` with `pdfx`) | `rgb` uses ink previews. `cmyk` writes process inks as DeviceCMYK, spot inks as Separation colour spaces and registration marks in /All, and honours `overprint`. |
| `spotsAsProcess` | `boolean` | `false` | With `cmyk`, convert spot inks to their CMYK builds instead of separate plates. |
| `colorPass` | `ColorPass` | | Custom colour pass; overrides `colorMode`. |
| `fonts` | `FontSource[]` | | Fonts to embed in addition to registered ones. |
| `title` | `string` | artboard id | PDF title. |
| `editable` | `boolean` | `false` | PDF for editing in Adobe Illustrator. See [PDF for Illustrator](#pdf-for-illustrator). When `false`, output is unchanged. |
| `pdfx` | `{ outputIntent }` | | Write PDF/X-4. See [PDF/X-4](#pdfx-4). |
| `report` | `boolean \| { title? }` | `false` | Append A4 preflight report pages after the artwork (proofs and approvals; not with `pdfx`). |

`ExportResult`: `bytes` (`Uint8Array`), `blob`, `inks` (ink map of the inks used), `issues`, `warnings` (font substitutions and similar), `pageSizeMm` (first page), `pages` (`{ artboard, pageSizeMm }` per page).

The page is trim + bleed + mark area. TrimBox and BleedBox are set. Artwork is clipped to the bleed. Text is vector text; each line is scaled horizontally to match its measured on-screen width so line breaks match the screen. CSS `letter-spacing` is written as PDF character spacing (`Tc`), which Illustrator opens as tracking, rather than folded into that scale. Fonts embedded whole (TTF/OTF) are laid out without contextual substitutions (`calt`, `liga` and similar), because the glyphs those pick have no width or text in a whole-font embed. The ink map is embedded as an attached `prepress-inks.json` and in the `PrepressInks` Info entry. Without `pdfx`, output is not PDF/X and has no ICC output intent.

#### PDF/X-4

```ts
const result = await exportPDF(ref, {
  pdfx: { outputIntent: { profile: "/icc/PSOcoated_v3.icc", identifier: "FOGRA51", condition: "PSO Coated v3" } },
  fonts: [{ family: "Inter", src: "/fonts/Inter-Regular.ttf" }],
});
```

Writes a PDF 1.6 file with a GTS_PDFX output intent and the embedded ICC profile (bytes or a URL; it must be a CMYK output profile), XMP metadata with `pdfxid:GTS_PDFXVersion`, `Trapped` and a document ID. CMYK is the default colour mode. If the file could not conform, the export rejects with a `PdfxError` listing why: RGB output or raw colours, or a font that is not embedded (register every font file). PDF/X-4 does not allow attachments, so the ink map is kept only in the Info dictionary. The library writes the structure the standard requires; validate files with your printer's preflight (Acrobat, callas pdfToolbox) before relying on them.

#### PDF for Illustrator

`editable: true` writes a PDF that a designer can open in Illustrator and edit without cleaning it up first:

```tsx
const result = await exportPDF(ref, { marks: true, editable: true });
downloadPDF(result, "label-illustrator.pdf");
```

- **No clip group.** There is no clip around the artwork. TrimBox and BleedBox are still set.
- **Editable text.** Every text run is a point-text object at 100% horizontal scale, in the right font when that font is installed. Embedded fonts keep their real PostScript name so Illustrator can match them. `warnings` lists every font used.
- **Marks.** Crop and registration marks are one group that you can select and delete separately from the artwork.

What it costs, and what Illustrator does not keep (tested in Illustrator 2024, see `DECISIONS.md` §11):

- Text is drawn at the PDF font's natural width, not squeezed to the screen. A line can come out slightly longer or shorter than on screen. `warnings` lists runs that differ by more than 3%.
- Each style run is its own text object: a line with bold allergens is several objects. Illustrator splits text at every font change, whatever the PDF says.
- Each line is its own point-text object. Illustrator never builds area text or paragraphs from a PDF.
- Every raster image opens in a clip group, with or without an alpha channel. Only a vector logo (paths) arrives without one.
- Everything is on one layer. Illustrator flattens PDF layers.
- The marks group is a clip group, clipped to the page. That is how Illustrator opens every PDF group.
- Dielines are not included. Illustrator would open them as printing paths.

Other export helpers: `downloadPDF(result, filename)` (browser) and `writePDF({ spec, inks, primitives }, options)`, which runs the marks, colour and write stages on a display list without a DOM (Node or server).

### Reports and version comparison

- `preflightReport(issues, { title? })` returns a JSON-serialisable summary (`ok`, counts by level, rule and artboard, the issues) to store with an approval. `formatReport(report, "text" | "markdown")` renders it for an email or a ticket.
- `diffDisplayLists(before, after)` compares two display lists, e.g. the `paint()` output stored with the approved version and the current one, and lists what was added, removed, moved or changed (`Text changed from "400 g" to "350 g".`). `changeAnnotations(changes)` turns them into `Artboard` `annotations`: green added, red removed, amber changed, blue moved.

```tsx
const approved: Primitive[] = await loadApprovedDisplayList(); // saved from ref.current.paint()
const [changes, setChanges] = useState<DisplayChange[]>([]);
useEffect(() => setChanges(diffDisplayLists(approved, ref.current!.paint())), [product]);
<Artboard ref={ref} annotations={changeAnnotations(changes)} ... />
```

### Batch checks in a headless browser

Measuring needs a browser, so batch preflight runs a real page. Call `enableAutomation()` on a page that renders a label (it exposes the mounted artboards as `window.__prepress`), then drive it from Node with Playwright or Puppeteer:

```tsx
// app/labels/[sku]/page.tsx (client component)
useEffect(() => enableAutomation(), []);
```

```ts
import { chromium } from "playwright";
import { checkUrls, formatReport } from "@crasi/prepress/node";

const browser = await chromium.launch();
const results = await checkUrls(browser, skus.map((s) => `http://localhost:3000/labels/${s}`), {
  concurrency: 4,
  pdf: { colorMode: "cmyk" }, // optional: also export each PDF
});
for (const r of results) console.log(r.url, r.error ?? formatReport(r.result!.report));
```

`checkPage(page, options)` does the same for one page you opened yourself. `@crasi/prepress/node` has no browser dependency of its own; byte options (font files, ICC profiles) are sent to the page for you.

### `registerFont({ family, weight?, style?, src })`

Registers a font file (URL or bytes). Preflight then reads the x-height from the file, and `exportPDF` embeds the font. TTF, OTF and WOFF work for both; WOFF2 works for preflight metrics only and is replaced by a standard font in the PDF (with a warning), because the font library cannot yet subset it reliably. Unregistered fonts are replaced in the PDF by the nearest standard PDF font (Helvetica, Times or Courier) with a warning. Call it in an effect or event handler, not at module scope, so it does not run during server rendering.

## Preflight rules

| Rule id | Level | Check |
|---|---|---|
| `eu1169.xHeight` | error (warn if unmeasurable) | Mandatory text x-height ≥ 1.2 mm, or ≥ 0.9 mm when `largestSurfaceCm2` < 80 (EU Regulation 1169/2011, Article 13). Measured from font metrics, not the nominal font size. The message suggests the smallest point size that passes. |
| `eu1169.fieldOfVision` | error | The name, net quantity and alcohol strength (roles `name`, `netQuantity`, `alcohol`) appear together on one face (Art. 13(5)). Use Panel `face` to group panels seen together. |
| `eu.netQuantityHeight` | error / warn | Figures of the net quantity (role `netQuantity`) are at least 2, 3, 4 or 6 mm high for ≤ 50, ≤ 200, ≤ 1000 and > 1000 g or ml (Directive 76/211/EEC). Measured from the font's "0". |
| `gs1.xDimension` | error | EAN-13, EAN-8 and UPC-A X-dimension between 0.264 mm and 0.660 mm (0.330 mm = 100%). |
| `gs1.moduleSize` | error | QR Code and Data Matrix module size between 0.396 and 0.990 mm (retail point of sale). `moduleSizeRule({ min, max })` for other applications. |
| `gs1.quietZone` | error | Quiet zones inside the trim with nothing intruding: EAN-13 11X/7X, EAN-8 7X, UPC-A 9X, QR Code 4X and Data Matrix 1X on all four sides. |
| `gs1.checkDigit` | error | EAN/UPC values have the right number of digits and a valid check digit; GS1 element strings are well formed; 2D data fits. |
| `gs1.contrast` | error / warn | Bars are dark and the background light under a scanner's red light: estimated symbol contrast grade C (40%) or better, from the ink builds. Red, orange and light bars fail. An estimate: verify printed proofs. |
| `gs1.barHeight` | warn | EAN/UPC bars are not truncated below the full height for their magnification. |
| `safeZone` | error | No text or barcode between the safe margin and the trim edge. |
| `bleed` | error / warn | Backgrounds that touch the trim edge extend to the full bleed (error). Backgrounds that stop less than 1 mm short of the trim risk a sliver after cutting (warn). |
| `inkLimit` | error | Distinct inks used ≤ `maxInks`; every ink name is declared; no rendered colour that is not a declared ink. |
| `layout.overflow` | error | Text and barcodes stay inside their panel; `fit="shrink"` text fits its box at the smallest allowed size. |
| `content.missing` | error | Mandatory text is not empty; every list item has a translation for the label's locale. |
| `print.totalInk` | warn / error | No ink's C+M+Y+K exceeds `maxTotalInk` (warn at an assumed 300% when unset). |
| `print.registration` | warn | Text under 8 pt and lines under 0.3 mm print on one plate, and are not reversed out of a multi-plate background. |
| `print.lineWidth` | warn | Lines are at least 0.1 mm (0.2 mm reversed). `lineWidthRule({ min, minReversed, level })` for other processes. |
| `print.specialInks` | error / warn | Printed die lines use a technical spot ink and load; underprint uses a spot ink; nothing else uses a technical ink. |

Not in `defaultRules`: `eu1169.particulars` (`particularsRule({ roles })`) checks that every mandatory particular is present, by role (`name`, `ingredients`, `netQuantity`, `bestBefore|useBy`, `operator`, `nutrition`; the Art. 16(2) list below 10 cm²). Which particulars apply depends on the product, so add it yourself or use `euFoodRules`.

The `eu1169.*` and `eu.*` rules are EU food-labelling rules. For other products, set `mandatory={false}` on text the x-height rule should not apply to, or leave the rules out of `rules`.

### Issue shape

```ts
type Issue = {
  level: "error" | "warn";
  rule: string;      // e.g. "eu1169.xHeight"
  node: string;      // e.g. "back/MandatoryText[storage]"
  message: string;   // includes measured and required values
  artboard?: string; // artboard id
  bbox?: Rect;       // affected area in mm
  fix?: {            // suggested change, when one is known
    description: string;  // "Set size to 6.9 pt"
    prop: string;         // component prop to change
    value: string | number | boolean;
  };
};
```

### Custom rules

Rules are plain objects with an `id` and a pure `check(document)` function. The document contains the artboard spec, inks, and every measured node (panels, text with its content and measured x-height and figure height, barcodes, lines, die lines) with geometry in mm.

```ts
import { defaultRules, defineRule } from "@crasi/prepress/core";

const barcodeOnBack = defineRule({
  id: "acme.barcodeOnBack",
  description: "Barcodes go on the back panel",
  check: (doc) =>
    doc.nodes
      .filter((n) => n.kind === "barcode" && n.panel !== "back")
      .map((n) => ({ level: "warn", node: n.id, message: `Barcode is on panel "${n.panel}", expected "back".`, bbox: n.bbox })),
});

<Artboard rules={[...defaultRules, barcodeOnBack]} ... />
```

`runPreflight(document, rules)` runs rules outside React, for example on the server against a stored document. A rule that throws is reported as an error issue instead of stopping the run.

## Development

```bash
npm install
npm run typecheck
npm run test
npm run test:e2e   # builds a fixture label with Vite and checks it in headless Chromium (needs Playwright's Chromium)
npm run build
```

## Out of scope

Non-EU regulations, a visual drag-and-drop editor, WOFF2 font embedding (see `DECISIONS.md` §2 and §19), ECI character sets in Data Matrix, and validated PDF/X conformance (the structure is written; validate with your printer's tools).

## License

MIT
