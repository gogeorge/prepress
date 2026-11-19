/**
 * Browser side of headless automation: a registry of mounted artboards and
 * `enableAutomation()`, which exposes them to a test runner or batch job as
 * `window.__prepress`. Nothing is exposed unless `enableAutomation` is called.
 */
import { exportPDF, type ExportPDFOptions, type ExportSource } from "../export/exportPDF.js";
import type { Issue } from "../preflight/types.js";
import { bytesToBase64, fromWire } from "./wire.js";

/** What the registry needs from an Artboard handle. */
export interface RegisteredArtboard extends ExportSource {
  readonly id: string;
}

const mounted = new Set<RegisteredArtboard>();

/** Called by Artboard on mount; returns the unregister function. */
export function registerArtboard(handle: RegisteredArtboard): () => void {
  mounted.add(handle);
  return () => {
    mounted.delete(handle);
  };
}

/** Mounted artboards, in mount order. */
export function mountedArtboards(): RegisteredArtboard[] {
  return [...mounted];
}

export interface AutomationExport {
  /** The PDF, base64-encoded. */
  pdf: string;
  issues: Issue[];
  warnings: string[];
  pages: Array<{ artboard: string; pageSizeMm: [number, number] }>;
}

export interface AutomationApi {
  version: 1;
  /** Ids of the mounted artboards. */
  list(): string[];
  /** Waits for fonts and layout, runs preflight, and returns the issues of the given (default: all) artboards. */
  preflight(ids?: string[]): Promise<Issue[]>;
  /** Exports the given (default: all) artboards as one PDF. Options come through `toWire`. */
  export(ids: string[] | undefined, options?: unknown): Promise<AutomationExport>;
}

declare global {
  interface Window {
    __prepress?: AutomationApi;
  }
}

function pick(ids: string[] | undefined): RegisteredArtboard[] {
  const all = mountedArtboards();
  if (!ids) return all;
  return ids.map((id) => {
    const a = all.find((x) => x.id === id);
    if (!a) throw new Error(`No mounted artboard with id "${id}" (mounted: ${all.map((x) => x.id).join(", ") || "none"})`);
    return a;
  });
}

/**
 * Exposes the mounted artboards as `window.__prepress`, for `checkPage` and
 * `checkUrls` from `@crasi/prepress/node` (or any script driving the page).
 * Call it from an effect on pages meant for automation. Returns a function
 * that removes it again.
 */
export function enableAutomation(): () => void {
  if (typeof window === "undefined") return () => {};
  const api: AutomationApi = {
    version: 1,
    list: () => mountedArtboards().map((a) => a.id),
    async preflight(ids) {
      const results = await Promise.all(pick(ids).map((a) => a.flush()));
      return results.flatMap((r) => r.issues);
    },
    async export(ids, options) {
      const opts = { failOn: "never" as const, ...fromWire<ExportPDFOptions>(options ?? {}) };
      const res = await exportPDF(pick(ids), opts);
      return { pdf: bytesToBase64(res.bytes), issues: res.issues, warnings: res.warnings, pages: res.pages };
    },
  };
  window.__prepress = api;
  return () => {
    if (window.__prepress === api) delete window.__prepress;
  };
}
