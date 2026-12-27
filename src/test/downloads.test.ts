import { describe, expect, it } from "vitest";

import {
  ANDROID_DOWNLOADS,
  areDownloadsPublishable,
  isPublishedDownload,
  isValidAndroidDownload,
  type AndroidDownload,
} from "@/lib/downloads";

const filled: AndroidDownload = {
  variant: "lite",
  url: "https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.0.0.apk",
  sizeMiB: 42.5,
  sha256: "a".repeat(64),
  signingCertSha256: "b".repeat(64),
  minAndroid: "8.0",
  version: "1.0.0",
};

describe("ANDROID_DOWNLOADS", () => {
  it("has exactly the lite and modern variants with their Android floors", () => {
    expect(ANDROID_DOWNLOADS.map((d) => [d.variant, d.minAndroid])).toEqual([
      ["lite", "8.0"],
      ["modern", "11"],
    ]);
  });

  it("is fully published from the measured 1.1.0 build, both variants together", () => {
    for (const download of ANDROID_DOWNLOADS) {
      expect(download.url).toBe(
        `https://madrasti-azure.vercel.app/downloads/madrasti-${download.variant}-1.1.0.apk`,
      );
      expect(download.version).toBe("1.1.0");
      expect(isValidAndroidDownload(download)).toBe(true);
      expect(isPublishedDownload(download)).toBe(true);
    }
    expect(areDownloadsPublishable(ANDROID_DOWNLOADS)).toBe(true);
  });
});

describe("isValidAndroidDownload all-or-nothing rule", () => {
  it("accepts a fully filled variant with a 64-hex sha256", () => {
    expect(isValidAndroidDownload(filled)).toBe(true);
    expect(isPublishedDownload(filled)).toBe(true);
  });

  it.each([
    ["url only", { ...filled, sizeMiB: null, sha256: null, version: null }],
    ["missing sha256", { ...filled, sha256: null }],
    ["missing signing certificate fingerprint", { ...filled, signingCertSha256: null }],
    ["short signing certificate fingerprint", { ...filled, signingCertSha256: "abc123" }],
    ["uppercase signing certificate fingerprint", { ...filled, signingCertSha256: "B".repeat(64) }],
    ["http url", { ...filled, url: "http://example.invalid/madrasti-lite.apk" }],
    ["javascript url", { ...filled, url: "javascript:alert(1)" }],
    ["relative url", { ...filled, url: "/madrasti-lite.apk" }],
    ["url with credentials", { ...filled, url: "https://user@example.invalid/x.apk" }],
    ["url with password only", { ...filled, url: "https://:pass@example.invalid/x.apk" }],
    ["url with space in path", { ...filled, url: "https://example.invalid/madrasti lite.apk" }],
    ["version padded with whitespace", { ...filled, version: " 1.0.0 " }],
    ["infinite size", { ...filled, sizeMiB: Number.POSITIVE_INFINITY }],
    ["NaN size", { ...filled, sizeMiB: Number.NaN }],
    ["three-decimal size", { ...filled, sizeMiB: 42.123 }],
    ["blank version", { ...filled, version: " " }],
    ["missing size", { ...filled, sizeMiB: null }],
    ["missing version", { ...filled, version: null }],
    ["short sha256", { ...filled, sha256: "abc123" }],
    ["non-hex sha256", { ...filled, sha256: "g".repeat(64) }],
    ["uppercase sha256", { ...filled, sha256: "A".repeat(64) }],
    ["zero size", { ...filled, sizeMiB: 0 }],
    ["empty url", { ...filled, url: "" }],
  ])("rejects %s", (_label, download) => {
    expect(isValidAndroidDownload(download)).toBe(false);
    expect(isPublishedDownload(download)).toBe(false);
  });
});

describe("areDownloadsPublishable simultaneous-publication guard", () => {
  const modernFilled: AndroidDownload = {
    ...filled,
    variant: "modern",
    url: "https://madrasti-azure.vercel.app/downloads/madrasti-modern-1.0.0.apk",
    sha256: "c".repeat(64),
    minAndroid: "11",
  };
  const unpublished: AndroidDownload = {
    variant: "modern",
    url: null,
    sizeMiB: null,
    sha256: null,
    signingCertSha256: null,
    minAndroid: "11",
    version: null,
  };

  it("accepts both unpublished and both published", () => {
    expect(areDownloadsPublishable(ANDROID_DOWNLOADS)).toBe(true);
    expect(areDownloadsPublishable([filled, modernFilled])).toBe(true);
  });

  it("refuses publishing one variant while the other is in preparation", () => {
    expect(areDownloadsPublishable([filled, unpublished])).toBe(false);
    expect(areDownloadsPublishable([{ ...unpublished, variant: "lite" }, modernFilled])).toBe(
      false,
    );
  });

  it("refuses empty, single, duplicated or oversized sets", () => {
    expect(areDownloadsPublishable([])).toBe(false);
    expect(areDownloadsPublishable([filled])).toBe(false);
    expect(areDownloadsPublishable([unpublished])).toBe(false);
    expect(areDownloadsPublishable([filled, { ...filled }])).toBe(false);
    expect(areDownloadsPublishable([modernFilled, { ...modernFilled }])).toBe(false);
    expect(
      areDownloadsPublishable([
        { ...unpublished, variant: "lite" },
        { ...unpublished, variant: "lite" },
      ]),
    ).toBe(false);
    expect(areDownloadsPublishable([filled, modernFilled, filled])).toBe(false);
  });

  it("refuses a set containing any invalid variant", () => {
    expect(
      areDownloadsPublishable([filled, { ...modernFilled, url: "http://x.invalid/a.apk" }]),
    ).toBe(false);
  });
});
