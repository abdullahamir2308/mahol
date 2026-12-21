/** Where "Download my data" goes back to when the export fails (the page shows a notice). */
export const EXPORT_FAILED_PATH = "/settings/safety?export=failed";
export const EXPORT_PATH = "/settings/safety/export";

/** `mahol-data-2026-12-21.json` (UTC date of the export). */
export function exportFileName(exportedAt: string | undefined, now: Date = new Date()): string {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(exportedAt ?? "")?.[0] ?? now.toISOString().slice(0, 10);
  return `mahol-data-${date}.json`;
}
