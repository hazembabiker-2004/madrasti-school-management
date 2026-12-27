/**
 * Honest download progress for the دفتر download sheet.
 *
 * The register only ever reports what really happened: bytes that
 * actually arrived over the wire, counted chunk by chunk. A percent
 * exists only when the server declared a trustworthy total
 * (Content-Length with no content-encoding — a compressed length
 * would understate the bytes the reader yields, so it is refused as
 * a denominator). Without a total the sheet shows received MiB only
 * and invents no percent, no ETA and no speed. The stamp ("done")
 * is a phase the caller sets after the file is really saved, never
 * a number reaching 100 on its own.
 */

export type DownloadPhase = "idle" | "downloading" | "done" | "error" | "cancelled";

export interface DownloadProgressView {
  phase: DownloadPhase;
  /** Bytes that really arrived so far. */
  receivedBytes: number;
  /** Declared total bytes, or null when the server did not say. */
  totalBytes: number | null;
  /** 0..100 from real bytes, or null without a trustworthy total. */
  percent: number | null;
  /** Ruled register rows already checked by real progress (of rows). */
  checkedRows: number;
  rows: number;
}

/** Ruled rows on the download sheet; each checks off at its real share. */
export const DOWNLOAD_ROWS = 10;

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

/** MiB with one decimal, the same unit the download page publishes. */
export function formatMiB(bytes: number): string {
  return (Math.max(0, bytes) / 1_048_576).toFixed(1);
}

/**
 * Weak-phone throttle: repaint the sheet at most every 150ms, or when
 * a whole extra MiB landed, or at a phase edge (first/last byte).
 * Counting never throttles — only rendering does.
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

/**
 * The trustworthy total from response headers, or null. A
 * content-encoding other than identity makes Content-Length describe
 * compressed bytes while the reader yields decoded bytes, so the
 * ratio would lie; refuse it and show received MiB only.
 */
export function declaredTotalBytes(headers: Headers): number | null {
  const encoding = headers.get("content-encoding");
  if (encoding && encoding.trim().toLowerCase() !== "identity") return null;
  const raw = headers.get("content-length");
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const total = Number(raw.trim());
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export class DownloadFailedError extends Error {
  readonly status: number | null;
  constructor(status: number | null) {
    super(status === null ? "DOWNLOAD_FAILED" : `DOWNLOAD_HTTP_${status}`);
    this.name = "DownloadFailedError";
    this.status = status;
  }
}

export interface StreamDownloadOptions {
  signal?: AbortSignal;
  onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
  /** Injectable for tests; defaults to the platform fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Stream a file counting real received bytes, then hand back one
 * Blob for saving. An HTML answer (an SPA fallback or an error page
 * wearing the file's URL) is refused instead of being saved under
 * the file's name. Cancellation rejects with the abort reason and
 * discards the partial bytes — a half file is never saved as whole.
 */
export async function streamDownload(
  url: string,
  options: StreamDownloadOptions = {},
): Promise<Blob> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    signal: options.signal ?? null,
    credentials: "omit",
    redirect: "follow",
  });
  if (!response.ok) throw new DownloadFailedError(response.status);
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) throw new DownloadFailedError(response.status);
  const total = declaredTotalBytes(response.headers);
  const type = contentType.split(";")[0]?.trim() || "application/octet-stream";

  if (!response.body) {
    // No readable stream (very old engine): the bytes still arrive
    // whole, but no intermediate progress exists to report honestly.
    const blob = await response.blob();
    options.onProgress?.(blob.size, total ?? blob.size);
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      received += value.byteLength;
      options.onProgress?.(received, total);
    }
  }
  if (received === 0) throw new DownloadFailedError(response.status);
  if (total !== null && received < total) throw new DownloadFailedError(response.status);
  return new Blob(chunks as BlobPart[], { type });
}

/** File name from a download URL's last path segment, decoded safely. */
export function downloadFileName(url: string, fallback: string): string {
  try {
    const segment = new URL(url).pathname.split("/").filter(Boolean).pop();
    if (!segment) return fallback;
    const decoded = decodeURIComponent(segment);
    return decoded.includes("/") || decoded.includes("\\") ? fallback : decoded;
  } catch {
    return fallback;
  }
}

/** Save a Blob through a temporary anchor; revokes the object URL. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke after the browser has taken the download; an immediate
  // revoke can cancel the save in some engines.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
