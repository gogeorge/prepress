/**
 * Preflight reports for approval workflows. Pure: no DOM.
 */
import type { Issue, Level } from "../preflight/types.js";

export interface PreflightReport {
  /** ISO timestamp. */
  generatedAt: string;
  /** Title, e.g. the product or job name. */
  title?: string;
  /** True when there are no errors. */
  ok: boolean;
  counts: { errors: number; warnings: number };
  /** Issue counts per rule id. */
  byRule: Record<string, { errors: number; warnings: number }>;
  /** Issue counts per artboard id. */
  byArtboard: Record<string, { errors: number; warnings: number }>;
  /** Every issue, errors first. */
  issues: Issue[];
}

const bump = (map: Record<string, { errors: number; warnings: number }>, key: string, level: Level) => {
  const c = (map[key] ??= { errors: 0, warnings: 0 });
  if (level === "error") c.errors++;
  else c.warnings++;
};

/** Summarises issues into a JSON-serialisable report, e.g. to store with an approval. */
export function preflightReport(issues: readonly Issue[], options: { title?: string; date?: Date } = {}): PreflightReport {
  const sorted = [...issues].sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  const byRule: PreflightReport["byRule"] = {};
  const byArtboard: PreflightReport["byArtboard"] = {};
  for (const i of sorted) {
    bump(byRule, i.rule, i.level);
    bump(byArtboard, i.artboard ?? "(none)", i.level);
  }
  const errors = sorted.filter((i) => i.level === "error").length;
  const report: PreflightReport = {
    generatedAt: (options.date ?? new Date()).toISOString(),
    ok: errors === 0,
    counts: { errors, warnings: sorted.length - errors },
    byRule,
    byArtboard,
    issues: sorted,
  };
  if (options.title !== undefined) report.title = options.title;
  return report;
}

/** One line per entry: what the PDF report page and `formatReport` print. */
export function reportLines(report: PreflightReport): Array<{ style: "title" | "heading" | "body" | "error" | "warn" | "muted"; text: string }> {
  const lines: Array<{ style: "title" | "heading" | "body" | "error" | "warn" | "muted"; text: string }> = [];
  lines.push({ style: "title", text: `Preflight report${report.title ? `: ${report.title}` : ""}` });
  lines.push({ style: "muted", text: `Generated ${report.generatedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC")}` });
  const { errors, warnings } = report.counts;
  lines.push({
    style: report.ok ? "body" : "error",
    text: `${report.ok ? "PASSED" : "FAILED"}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`,
  });
  if (report.issues.length) lines.push({ style: "heading", text: "Issues" });
  for (const i of report.issues) {
    lines.push({ style: i.level === "error" ? "error" : "warn", text: `${i.level.toUpperCase()}  ${i.rule}  ${i.artboard ? i.artboard + " > " : ""}${i.node}` });
    lines.push({ style: "body", text: i.message });
    if (i.fix) lines.push({ style: "muted", text: `Suggested fix: ${i.fix.description}` });
  }
  lines.push({ style: "muted", text: "Preflight assists review. It is not legal or regulatory sign-off." });
  return lines;
}

/** Plain text or Markdown rendering of a report, e.g. for an email or a ticket. */
export function formatReport(report: PreflightReport, format: "text" | "markdown" = "text"): string {
  if (format === "text") return reportLines(report).map((l) => (l.style === "body" || l.style === "muted" ? "  " : "") + l.text).join("\n");
  const out: string[] = [`# Preflight report${report.title ? `: ${report.title}` : ""}`, "", `Generated ${report.generatedAt}`, ""];
  out.push(`**${report.ok ? "Passed" : "Failed"}**: ${report.counts.errors} errors, ${report.counts.warnings} warnings`, "");
  if (report.issues.length) {
    out.push("| Level | Rule | Node | Message |", "|---|---|---|---|");
    const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
    for (const i of report.issues) {
      const node = `${i.artboard ? i.artboard + " › " : ""}${i.node}`;
      out.push(`| ${i.level} | \`${i.rule}\` | ${cell(node)} | ${cell(i.message)}${i.fix ? ` _Fix: ${cell(i.fix.description)}_` : ""} |`);
    }
    out.push("");
  }
  out.push("_Preflight assists review. It is not legal or regulatory sign-off._");
  return out.join("\n");
}
