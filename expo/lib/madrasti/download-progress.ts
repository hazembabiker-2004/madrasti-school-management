// Honest download/export progress for the دفتر sheet, mirroring the
// web logic in src/lib/download-progress.ts. The register reports
// only what really happened: bytes (or items) that actually arrived.
// A percent exists only with a trustworthy total; without one the
// sheet names what arrived and invents no percent, ETA or speed.
// The stamp is a phase set after the file is really saved/opened,
// never a number reaching 100 on its own. Expo has no download or
// export operation of its own today except opening the website's
// download page; this is the reusable mirror any future one uses.

export type DownloadPhase = "idle" | "downloading" | "done" | "error" | "cancelled";

export interface DownloadProgressView {
  phase: DownloadPhase;
  receivedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  checkedRows: number;
  rows: number;
}

/** Ruled rows on the sheet; lite phones draw fewer, count stays true. */
export const DOWNLOAD_ROWS = 10;
export const DOWNLOAD_ROWS_LITE = 6;

export function downloadProgressView(
  phase: DownloadPhase,
  receivedBytes: number,
  totalBytes: number | null,
  rows: number = DOWNLOAD_ROWS,
): DownloadProgressView {
  const received = Math.max(0, Math.floor(receivedBytes));
  const total =
    totalBytes !== null && Number.isFinite(totalBytes) && totalBytes > 0
      ? Math.floor(totalBytes)
      : null;
  const percent =
    phase === "done"
      ? 100
      : total === null
        ? null
        : Math.min(100, Math.floor((received / total) * 100));
  const checkedRows =
    phase === "done"
      ? rows
      : percent === null
        ? 0
        : Math.min(rows, Math.floor((percent / 100) * rows));
  return { phase, receivedBytes: received, totalBytes: total, percent, checkedRows, rows };
}

/** MiB with one decimal, the unit the download page publishes. */
export function formatMiB(bytes: number): string {
  return (Math.max(0, bytes) / 1_048_576).toFixed(1);
}

/**
 * Weak-phone throttle: repaint at most every 150ms, or when a whole
 * extra MiB landed, or at a phase edge. Counting never throttles.
 */
export function shouldPaintProgress(
  lastPaintedAtMs: number,
  lastPaintedBytes: number,
  nowMs: number,
  receivedBytes: number,
  totalBytes: number | null,
): boolean {
  if (lastPaintedBytes === 0 && receivedBytes > 0) return true;
  if (totalBytes !== null && receivedBytes >= totalBytes) return true;
  if (receivedBytes - lastPaintedBytes >= 1_048_576) return true;
  return nowMs - lastPaintedAtMs >= 150;
}
