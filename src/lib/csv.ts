/**
 * Spreadsheet-safe CSV export. Student/guardian names are user input, so a
 * cell must never become a formula when the file opens in Excel/Sheets
 * (CSV injection): text starting with =, +, -, @, |, % or a tab/CR is
 * neutralized with a leading apostrophe, per OWASP guidance. Real numbers
 * stay numeric so totals still compute.
 */

export type CsvCell = string | number | null;

const FORMULA_LEAD = /^[=+\-@|%\t\r]/;

function csvCell(value: CsvCell): string {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  // Leading spaces do not stop spreadsheets from evaluating a formula.
  const text = FORMULA_LEAD.test(value.trimStart()) ? `'${value}` : value;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180-style CSV with a UTF-8 BOM so Arabic opens correctly. */
export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** File names come from report titles; keep them plain and path-free. */
export function safeCsvFilename(name: string): string {
  const base = [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "-" : ch))
    .join("")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 80);
  return `${base || "export"}.csv`;
}

export function downloadCsv(filename: string, rows: readonly (readonly CsvCell[])[]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeCsvFilename(filename.replace(/\.csv$/i, ""));
  anchor.click();
  URL.revokeObjectURL(url);
}
