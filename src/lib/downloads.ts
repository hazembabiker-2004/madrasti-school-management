/**
 * Direct Android package (APK) downloads for the public download page.
 *
 * Two variants of the same app (same applicationId, signing key and
 * version): "lite" for older/weaker phones (Android 8.0+, both ARM
 * architectures, lighter motion) and "modern" for Android 11+
 * (arm64-v8a only, full experience). Because lite carries two native
 * architectures it may be the larger file despite its lighter motion.
 *
 * Every publishable field is `null` until a verified, release-signed
 * build is measured. While null, the page shows an honest
 * "in preparation" state with no download button — never point these
 * at a placeholder, a debug-signed build, or an unmeasured file.
 * Fields are filled together, from one measured build only: either
 * all publishable fields are null, or all are filled, the URL is
 * https, the size is finite with one decimal, and both SHA-256
 * fingerprints (file and signing certificate) are 64 hex digits.
 * The two variants publish together or not at all
 * (areDownloadsPublishable) unless the owner explicitly decides
 * otherwise in a documented change to that guard.
 */
export interface AndroidDownload {
  variant: "lite" | "modern";
  /** Download URL of the verified APK (https only), or null while in preparation. */
  url: string | null;
  /** Measured file size in MiB (bytes / 1,048,576, one decimal), or null. */
  sizeMiB: number | null;
  /** SHA-256 of the published file (64 hex digits), or null. */
  sha256: string | null;
  /** SHA-256 fingerprint of the release signing certificate (64 hex digits), or null. */
  signingCertSha256: string | null;
  /** Oldest supported Android release, e.g. "8.0" or "11". */
  minAndroid: string;
  /** versionName of the published build, or null. */
  version: string | null;
}

export const ANDROID_DOWNLOADS: AndroidDownload[] = [
  {
    variant: "lite",
    url: null,
    sizeMiB: null,
    sha256: null,
    signingCertSha256: null,
    minAndroid: "8.0",
    version: null,
  },
  {
    variant: "modern",
    url: null,
    sizeMiB: null,
    sha256: null,
    signingCertSha256: null,
    minAndroid: "11",
    version: null,
  },
];

const SHA256_HEX = /^[0-9a-f]{64}$/;

function isHttpsUrl(url: string): boolean {
  // Any whitespace anywhere (edges or inside the path) is refused:
  // the URL parser would silently encode/strip it, hiding a typo.
  if (/\s/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.length > 0 &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function isOneDecimalSize(sizeMiB: number): boolean {
  return (
    Number.isFinite(sizeMiB) &&
    sizeMiB > 0 &&
    Math.abs(sizeMiB * 10 - Math.round(sizeMiB * 10)) < 1e-9
  );
}

/**
 * The all-or-nothing publishing rule: a variant is either fully
 * unpublished (every publishable field null) or fully published
 * (https URL without credentials or whitespace, finite one-decimal
 * size, both fingerprints 64-hex, version without surrounding
 * whitespace). Partial or malformed fills are invalid and
 * must never ship.
 */
export function isValidAndroidDownload(download: AndroidDownload): boolean {
  const fields = [
    download.url,
    download.sizeMiB,
    download.sha256,
    download.signingCertSha256,
    download.version,
  ];
  if (fields.every((field) => field === null)) return true;
  return (
    typeof download.url === "string" &&
    isHttpsUrl(download.url) &&
    typeof download.sizeMiB === "number" &&
    isOneDecimalSize(download.sizeMiB) &&
    typeof download.sha256 === "string" &&
    SHA256_HEX.test(download.sha256) &&
    typeof download.signingCertSha256 === "string" &&
    SHA256_HEX.test(download.signingCertSha256) &&
    typeof download.version === "string" &&
    download.version.length > 0 &&
    download.version === download.version.trim()
  );
}

/** True only when the variant itself is completely and validly filled. */
export function isPublishedDownload(download: AndroidDownload): boolean {
  return download.url !== null && isValidAndroidDownload(download);
}

/**
 * Simultaneous-publication guard: the set must be exactly the two
 * variants (one lite, one modern — no empty, single or duplicated
 * set), every variant valid, and either all published or none.
 * One published variant beside an "in preparation" other is
 * refused (fail closed: the page shows preparation for both) unless
 * the owner explicitly approves partial publication and this guard
 * is changed in that documented decision.
 */
export function areDownloadsPublishable(downloads: readonly AndroidDownload[]): boolean {
  if (downloads.length !== 2) return false;
  const variants = new Set(downloads.map((download) => download.variant));
  if (!variants.has("lite") || !variants.has("modern")) return false;
  if (!downloads.every(isValidAndroidDownload)) return false;
  const published = downloads.filter(isPublishedDownload).length;
  return published === 0 || published === downloads.length;
}
