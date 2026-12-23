/** Pure display helpers for reports: distribution buckets and CSV export. */

export interface DistributionBucket {
  label: string;
  count: number;
  share: number;
}

/** A percentage is only countable when it is finite and inside 0–100. */
export function isValidPercent(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0 && value <= 100;
}

/**
 * Bucket percentages into honest half-open bands: 0–<50, 50–<65, 65–<80,
 * 80–<90 and the closed top band 90–100 (so 89.5 is never labelled "80–89").
 * Null, NaN, infinite and out-of-range values are excluded from both the
 * counts and the share denominator instead of silently skewing the chart.
 */
export function distribution(values: Array<number | null>): DistributionBucket[] {
  const bands: Array<{ label: string; min: number; max: number }> = [
    { label: "90–100", min: 90, max: 100 },
    { label: "80–<90", min: 80, max: 90 },
    { label: "65–<80", min: 65, max: 80 },
    { label: "50–<65", min: 50, max: 65 },
    { label: "0–<50", min: 0, max: 50 },
  ];
  const present = values.filter(isValidPercent);
  return bands.map((band) => {
    const count = present.filter(
      (value) => value >= band.min && (band.max === 100 ? value <= 100 : value < band.max),
    ).length;
    return {
      label: band.label,
      count,
      share: present.length === 0 ? 0 : Math.round((count / present.length) * 100),
    };
  });
}

/**
 * Neutralise spreadsheet formula injection (OWASP CSV Injection): a text cell
 * whose first non-whitespace character is one of `= + - @ | %` — or which
 * starts with a tab/carriage return that a spreadsheet may strip before
 * evaluating — gets a leading apostrophe so it is stored as plain text.
 * Genuine numbers (including negatives) are left untouched.
 */
function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = /^[ \t\r\n]*[=+\-@|%]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180-style CSV with a UTF-8 BOM so Arabic opens correctly in spreadsheets. */
export function toCsv(rows: Array<Array<string | number | null>>): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * Build a contextual, filesystem-safe `.csv` filename from parts such as
 * section, term, student and date. Path separators, control characters and
 * other unsafe characters are dropped, whitespace becomes `-`, and the name
 * is length-capped so Arabic context survives without breaking downloads.
 */
export function csvFilename(parts: Array<string | null | undefined>): string {
  const slug = parts
    .map((part) =>
      (part ?? "")
        // eslint-disable-next-line no-control-regex -- stripping control chars is the point
        .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ")
        .trim()
        .replace(/\s+/g, "-")
        .replace(/^[.-]+|[.-]+$/g, ""),
    )
    .filter(Boolean)
    .join("-")
    .slice(0, 120)
    .replace(/[.-]+$/g, "");
  return `${slug || "madrasti-export"}.csv`;
}

export function downloadCsv(filename: string, rows: Array<Array<string | number | null>>): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  // Some browsers only honour the download when the anchor is in the document.
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
