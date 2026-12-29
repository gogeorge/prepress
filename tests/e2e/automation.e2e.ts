import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPage, checkUrls } from "../../src/node.js";
import { pageContent, separations } from "../helpers/pdf.js";

const fixture = fileURLToPath(new URL("./fixture/", import.meta.url));
const fonts = fileURLToPath(new URL("../../examples/next-app/public/fonts/", import.meta.url));
let dir: string;
let server: Server;
let base: string;
let browser: Browser;

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".svg": "image/svg+xml", ".woff": "font/woff" };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "prepress-e2e-"));
  const out = join(dir, "out");
  await build({ root: fixture, logLevel: "error", publicDir: false, build: { outDir: out, emptyOutDir: true } });
  copyFileSync(join(fixture, "die.svg"), join(out, "die.svg"));
  copyFileSync(join(fonts, "inter-latin-400-normal.woff"), join(out, "inter-400.woff"));
  copyFileSync(join(fonts, "inter-latin-700-normal.woff"), join(out, "inter-700.woff"));
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const file = join(out, path === "/" ? "index.html" : path);
    try {
      const body = readFileSync(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("headless automation (real browser)", () => {
  it("preflights the label without issues", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/?variant=ok`);
    const r = await checkPage(page);
    await page.close();
    expect(r.artboards).toEqual(["front", "back"]);
    expect(r.issues, JSON.stringify(r.issues, null, 2)).toEqual([]);
    expect(r.report.ok).toBe(true);
  });

  it("exports both artboards with separations, die line and underprint", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/?variant=ok`);
    const r = await checkPage(page, { pdf: { colorMode: "cmyk" } });
    await page.close();
    expect(r.pages?.map((p) => p.artboard)).toEqual(["front", "back"]);
    const pdf = await PDFDocument.load(r.pdf!, { updateMetadata: false });
    expect(pdf.getPageCount()).toBe(2);
    const seps = Object.values(separations(pdf, pdf.getPage(0).node.Resources())).sort();
    expect(seps).toEqual(["All", "CutContour", "White"]);
    const { content } = await pageContent(r.pdf!, 0);
    expect(content).toMatch(/ c\s/); // rounded die line corners as curves
    expect(r.warnings.join(" ")).not.toMatch(/Inter.*not registered|magenta/);
  });

  it("checks many pages and reports each", async () => {
    const results = await checkUrls(browser, [`${base}/?variant=ok`, `${base}/?variant=bad`, `${base}/missing`], { concurrency: 2, timeout: 5_000 });
    expect(results[0]!.result?.issues).toEqual([]);
    const rules = results[1]!.result!.issues.map((i) => i.rule).sort();
    // 4 pt paper text reversed out of a two-plate red is also a registration risk.
    expect(rules).toEqual(["eu1169.xHeight", "gs1.checkDigit", "print.registration"]);
    expect(results[1]!.result!.issues.find((i) => i.rule === "gs1.checkDigit")?.fix?.value).toBe("4006381333931");
    expect(results[2]!.error).toMatch(/Timeout|timeout/);
  }, 60_000);
});
