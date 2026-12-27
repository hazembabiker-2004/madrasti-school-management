// دفتر download sheet: progress is counted from real bytes only.
// A percent exists solely with a trustworthy declared total; the
// stamp waits for the saved file; a partial or HTML answer is
// refused; the native direct link always stands beside streaming.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApkDownloadButton, DownloadSheet } from "@/components/app/DownloadProgress";
import i18n from "@/lib/i18n";
import {
  declaredTotalBytes,
  downloadFileName,
  downloadProgressView,
  formatMiB,
  shouldPaintProgress,
  streamDownload,
} from "@/lib/download-progress";

describe("downloadProgressView honesty", () => {
  it("percent and checked rows come from real bytes over a known total", () => {
    const view = downloadProgressView("downloading", 30, 100);
    expect(view.percent).toBe(30);
    expect(view.checkedRows).toBe(3);
    expect(downloadProgressView("downloading", 150, 100).percent).toBe(100);
    expect(downloadProgressView("downloading", -5, 100).receivedBytes).toBe(0);
  });

  it("no total means no invented percent and no checked rows", () => {
    const view = downloadProgressView("downloading", 5_000_000, null);
    expect(view.percent).toBeNull();
    expect(view.checkedRows).toBe(0);
    expect(downloadProgressView("downloading", 10, 0).percent).toBeNull();
  });

  it("the stamp phase completes the sheet; error never claims 100", () => {
    expect(downloadProgressView("done", 90, 100)).toMatchObject({
      percent: 100,
      checkedRows: 10,
    });
    expect(downloadProgressView("error", 90, 100).percent).toBe(90);
  });

  it("formats MiB in the published unit and throttles painting", () => {
    expect(formatMiB(55.1 * 1_048_576)).toBe("55.1");
    expect(shouldPaintProgress(0, 0, 10, 1, 100)).toBe(true);
    expect(shouldPaintProgress(1_000, 500, 1_050, 600, 100_000)).toBe(false);
    expect(shouldPaintProgress(1_000, 500, 1_200, 600, 100_000)).toBe(true);
    expect(shouldPaintProgress(1_000, 500, 1_010, 2_000_000, 100_000_000)).toBe(true);
    expect(shouldPaintProgress(1_000, 99, 1_010, 100, 100)).toBe(true);
  });
});

describe("declaredTotalBytes", () => {
  it("trusts Content-Length only without content-encoding", () => {
    expect(declaredTotalBytes(new Headers({ "content-length": "1234" }))).toBe(1234);
    expect(
      declaredTotalBytes(new Headers({ "content-length": "1234", "content-encoding": "identity" })),
    ).toBe(1234);
    expect(
      declaredTotalBytes(new Headers({ "content-length": "1234", "content-encoding": "gzip" })),
    ).toBeNull();
    expect(declaredTotalBytes(new Headers())).toBeNull();
    expect(declaredTotalBytes(new Headers({ "content-length": "12.5" }))).toBeNull();
    expect(declaredTotalBytes(new Headers({ "content-length": "0" }))).toBeNull();
  });
});

function streamedResponse(chunks: Uint8Array[], headers: Record<string, string>): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers });
}

describe("streamDownload", () => {
  it("counts real chunk bytes and returns the whole blob", async () => {
    const seen: [number, number | null][] = [];
    const fetchImpl = vi.fn(async () =>
      streamedResponse([new Uint8Array(40), new Uint8Array(60)], {
        "content-length": "100",
        "content-type": "application/vnd.android.package-archive",
      }),
    );
    const blob = await streamDownload("https://example.test/app.apk", {
      fetchImpl: fetchImpl as typeof fetch,
      onProgress: (bytes, total) => seen.push([bytes, total]),
    });
    expect(seen).toEqual([
      [40, 100],
      [100, 100],
    ]);
    expect(blob.size).toBe(100);
  });

  it("refuses an HTML answer wearing the file URL", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("<html></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    await expect(
      streamDownload("https://example.test/app.apk", { fetchImpl: fetchImpl as typeof fetch }),
    ).rejects.toThrow();
  });

  it("refuses a truncated body and an HTTP error", async () => {
    const truncated = vi.fn(async () =>
      streamedResponse([new Uint8Array(40)], {
        "content-length": "100",
        "content-type": "application/octet-stream",
      }),
    );
    await expect(
      streamDownload("https://example.test/app.apk", { fetchImpl: truncated as typeof fetch }),
    ).rejects.toThrow();
    const missing = vi.fn(async () => new Response("no", { status: 404 }));
    await expect(
      streamDownload("https://example.test/app.apk", { fetchImpl: missing as typeof fetch }),
    ).rejects.toThrow("DOWNLOAD_HTTP_404");
  });

  it("derives a safe file name from the published URL", () => {
    expect(
      downloadFileName(
        "https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.1.0.apk",
        "madrasti.apk",
      ),
    ).toBe("madrasti-lite-1.1.0.apk");
    expect(downloadFileName("not a url", "madrasti.apk")).toBe("madrasti.apk");
  });
});

describe("DownloadSheet rendering", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ar");
  });

  it("shows a real percent progressbar and checked register rows", () => {
    const { container } = render(
      <DownloadSheet
        name="مدرستي — للهواتف الخفيفة"
        view={downloadProgressView("downloading", 30 * 1_048_576, 100 * 1_048_576)}
      />,
    );
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "30");
    expect(screen.getByText(/30\.0 من 100\.0 MiB/)).toBeInTheDocument();
    expect(container.querySelectorAll(".download-row-stamp")).toHaveLength(3);
    expect(screen.getByText(/ابقَ في هذه الصفحة/)).toBeInTheDocument();
  });

  it("without a total it breathes indeterminately and invents no percent", () => {
    const { container } = render(
      <DownloadSheet
        kind="export"
        name="الحضور"
        view={downloadProgressView("downloading", 0, null)}
      />,
    );
    const bar = screen.getByRole("progressbar");
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(container.querySelectorAll(".download-row-waiting")).toHaveLength(10);
    expect(screen.queryByText(/٪/)).toBeNull();
  });

  it("done stamps تم and error offers retry plus the direct link", () => {
    const { rerender } = render(
      <DownloadSheet name="مدرستي" view={downloadProgressView("done", 100, 100)} />,
    );
    expect(screen.getByText(/تم التنزيل/)).toBeInTheDocument();
    rerender(
      <DownloadSheet
        name="مدرستي"
        view={downloadProgressView("error", 40, 100)}
        onRetry={() => undefined}
        directUrl="https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.1.0.apk"
      />,
    );
    expect(screen.getByText(/توقف التنزيل/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "حاول مجدداً" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /رابط مباشر/ })).toHaveAttribute("download");
  });
});

describe("ApkDownloadButton flow", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ar");
    vi.restoreAllMocks();
  });

  it("streams, saves and stamps; the direct link stands beside it", async () => {
    const fetchMock = vi.fn(async () =>
      streamedResponse([new Uint8Array(50), new Uint8Array(50)], {
        "content-length": "100",
        "content-type": "application/vnd.android.package-archive",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:apk");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    render(
      <ApkDownloadButton
        url="https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.1.0.apk"
        name="مدرستي — للهواتف الخفيفة"
        label="تنزيل APK لأندرويد"
      />,
    );
    expect(screen.getByRole("link", { name: /رابط مباشر/ })).toHaveAttribute(
      "href",
      "https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.1.0.apk",
    );
    fireEvent.click(screen.getByRole("button", { name: "تنزيل APK لأندرويد" }));
    await waitFor(() => expect(screen.getByText(/تم التنزيل/)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("a failed stream says so and never stamps done", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 503 })),
    );
    render(
      <ApkDownloadButton
        url="https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.1.0.apk"
        name="مدرستي"
        label="تنزيل APK لأندرويد"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "تنزيل APK لأندرويد" }));
    await waitFor(() => expect(screen.getByText(/توقف التنزيل/)).toBeInTheDocument());
    expect(screen.queryByText(/تم التنزيل/)).toBeNull();
    vi.unstubAllGlobals();
  });
});
