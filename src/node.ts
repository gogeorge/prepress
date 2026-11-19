/**
 * Headless preflight and export from Node, through a browser page driven by
 * Playwright, Puppeteer or similar. The page must render the label(s) and
 * call `enableAutomation()` from `@crasi/prepress`. This entry has no React
 * and no browser dependency of its own: you pass the page.
 *
 * ```ts
 * import { chromium } from "playwright";
 * import { checkUrls } from "@crasi/prepress/node";
 * const browser = await chromium.launch();
 * const results = await checkUrls(browser, urls, { pdf: { colorMode: "cmyk" } });
 * ```
 */
import type { AutomationExport } from "./automation/browser.js";
import { base64ToBytes, toWire } from "./automation/wire.js";
import type { ExportPDFOptions } from "./export/exportPDF.js";
import type { Issue } from "./preflight/types.js";
import { preflightReport, type PreflightReport } from "./review/report.js";

/** The parts of a Playwright or Puppeteer page this module uses. */
export interface AutomationPage {
  evaluate(pageFunction: any, arg?: any): Promise<any>;
  waitForFunction(pageFunction: any, ...args: any[]): Promise<unknown>;
}

/** A browser that opens pages (Playwright Browser/BrowserContext, Puppeteer Browser). */
export interface AutomationBrowser {
  newPage(): Promise<AutomationPage & { goto(url: string, options?: any): Promise<unknown>; close(): Promise<void> }>;
}

export interface CheckOptions {
  /** Artboard ids to check. Default: every mounted artboard. */
  artboards?: string[];
  /**
   * Also export a PDF: `true` or export options. Byte options (font files,
   * ICC profiles) are transferred to the page. `failOn` defaults to "never"
   * so the PDF is returned with its issues.
   */
  pdf?: boolean | ExportPDFOptions;
  /** How long to wait for an artboard to mount, in ms. Default 30 000. */
  timeout?: number;
  /** Title for the report. */
  title?: string;
}

export interface CheckResult {
  artboards: string[];
  issues: Issue[];
  report: PreflightReport;
  /** The PDF, when requested. */
  pdf?: Uint8Array;
  warnings: string[];
  pages?: AutomationExport["pages"];
}

/** Waits for the page's artboards, then runs preflight and (optionally) exports a PDF. */
export async function checkPage(page: AutomationPage, options: CheckOptions = {}): Promise<CheckResult> {
  await page.waitForFunction(
    () => {
      const api = (globalThis as { __prepress?: { list(): string[] } }).__prepress;
      return !!api && api.list().length > 0;
    },
    undefined,
    { timeout: options.timeout ?? 30_000 },
  );
  const artboards: string[] = options.artboards ?? (await page.evaluate(() => (globalThis as any).__prepress.list()));
  const title = options.title !== undefined ? { title: options.title } : {};
  if (options.pdf) {
    const opts = toWire(options.pdf === true ? {} : options.pdf);
    const res: AutomationExport = await page.evaluate(([ids, o]: [string[], unknown]) => (globalThis as any).__prepress.export(ids, o), [artboards, opts]);
    return { artboards, issues: res.issues, report: preflightReport(res.issues, title), pdf: base64ToBytes(res.pdf), warnings: res.warnings, pages: res.pages };
  }
  const issues: Issue[] = await page.evaluate((ids: string[]) => (globalThis as any).__prepress.preflight(ids), artboards);
  return { artboards, issues, report: preflightReport(issues, title), warnings: [] };
}

export interface UrlResult {
  url: string;
  result?: CheckResult;
  error?: string;
}

/**
 * Checks many pages, a few at a time: opens each URL, runs `checkPage`, and
 * closes it. Failures are reported per URL instead of stopping the batch.
 */
export async function checkUrls(
  browser: AutomationBrowser,
  urls: readonly string[],
  options: CheckOptions & { concurrency?: number; onResult?: (r: UrlResult) => void } = {},
): Promise<UrlResult[]> {
  const results: UrlResult[] = new Array(urls.length);
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      const url = urls[i]!;
      const page = await browser.newPage();
      let r: UrlResult;
      try {
        await page.goto(url);
        r = { url, result: await checkPage(page, options) };
      } catch (e) {
        r = { url, error: e instanceof Error ? e.message : String(e) };
      } finally {
        await page.close().catch(() => undefined);
      }
      results[i] = r;
      options.onResult?.(r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 4, urls.length)) }, worker));
  return results;
}

export { preflightReport, formatReport } from "./review/report.js";
export type { PreflightReport } from "./review/report.js";
export type { Issue } from "./preflight/types.js";
