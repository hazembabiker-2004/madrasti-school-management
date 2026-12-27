// دفتر download sheet logic (Expo mirror of the web sheet): real
// counts only, no invented percent, stamp only in the done phase.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DOWNLOAD_ROWS,
  DOWNLOAD_ROWS_LITE,
  downloadProgressView,
  formatMiB,
  shouldPaintProgress,
} from "./download-progress";

describe("downloadProgressView", () => {
  test("percent and checked rows come from real bytes over a known total", () => {
    const view = downloadProgressView("downloading", 30, 100);
    expect(view.percent).toBe(30);
    expect(view.checkedRows).toBe(3);
    expect(downloadProgressView("downloading", 150, 100).percent).toBe(100);
  });

  test("no total means no invented percent", () => {
    const view = downloadProgressView("downloading", 5_000_000, null);
    expect(view.percent).toBeNull();
    expect(view.checkedRows).toBe(0);
  });

  test("done completes the sheet; error never claims 100", () => {
    expect(downloadProgressView("done", 90, 100).percent).toBe(100);
    expect(downloadProgressView("done", 90, 100).checkedRows).toBe(DOWNLOAD_ROWS);
    expect(downloadProgressView("error", 90, 100).percent).toBe(90);
  });

  test("lite draws fewer rows without hiding the count", () => {
    const view = downloadProgressView("downloading", 50, 100, DOWNLOAD_ROWS_LITE);
    expect(view.rows).toBe(6);
    expect(view.checkedRows).toBe(3);
    expect(view.percent).toBe(50);
  });

  test("formats MiB and throttles painting for weak phones", () => {
    expect(formatMiB(42.3 * 1_048_576)).toBe("42.3");
    expect(shouldPaintProgress(1_000, 500, 1_050, 600, 100_000)).toBe(false);
    expect(shouldPaintProgress(1_000, 500, 1_200, 600, 100_000)).toBe(true);
    expect(shouldPaintProgress(1_000, 99, 1_010, 100, 100)).toBe(true);
  });
});

describe("download sheet surface guards", () => {
  const root = join(import.meta.dir, "..", "..");
  const sheet = readFileSync(join(root, "components/madrasti/download-progress.tsx"), "utf8");
  const screen = readFileSync(join(root, "app/download.tsx"), "utf8");

  test("motion rests under reduced motion and runs on the native driver", () => {
    expect(sheet).toContain("useReduceMotion()");
    expect(sheet).toContain("useNativeDriver: true");
    expect(sheet).not.toContain("ActivityIndicator");
  });

  test("the download screen wires the sheet to opening the page only", () => {
    expect(screen).toContain("DownloadSheet");
    expect(screen).toContain("downloadOpeningPage");
    expect(screen).not.toContain(".apk");
  });
});
