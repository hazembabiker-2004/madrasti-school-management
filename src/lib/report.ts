/** Pure display helpers for reports: distribution buckets and CSV export. */

export interface DistributionBucket {
  label: string;
  count: number;
  share: number;
}

/** Bucket percentages into 0–49, 50–64, 65–79, 80–89, 90–100 bands. */
export function distribution(values: Array<number | null>): DistributionBucket[] {
  const bands: Array<{ label: string; min: number; max: number }> = [
    { label: "90–100", min: 90, max: 100 },
    { label: "80–89", min: 80, max: 90 },
    { label: "65–79", min: 65, max: 80 },
    { label: "50–64", min: 50, max: 65 },
    { label: "0–49", min: 0, max: 50 },
  ];
  const present = values.filter((value): value is number => value !== null);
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

function csvCell(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180-style CSV with a UTF-8 BOM so Arabic opens correctly in spreadsheets. */
export function toCsv(rows: Array<Array<string | number | null>>): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function downloadCsv(filename: string, rows: Array<Array<string | number | null>>): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
