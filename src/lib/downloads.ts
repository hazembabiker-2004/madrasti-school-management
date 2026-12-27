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
 *
 * The APK host is pinned by an allowlist (isAllowedApkUrl), checked
 * in areDownloadsPublishable — the gate the download page renders
 * from — so filling the URLs can never point the download buttons
 * at an arbitrary host, however valid the rest of the shape is.
 * The values below are filled from the measured, release-signed
 * 1.2.0 build (versionCode 3, from main 696a0c4 after PR #123, with the download-sheet slice) and may only ship in
 * the same change that carries both APKs as fingerprint-pinned
 * gzip+base64 parts under downloads-src/, assembled into
 * public/downloads/ at build time by
 * scripts/assemble-downloads.mjs — never ahead of the files. The
 * allowlist names the only hosts a fill may use, and widening it
 * is an owner decision in the same documented change.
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
    url: "https://madrasti-azure.vercel.app/downloads/madrasti-lite-1.2.0.apk",
    sizeMiB: 52.9,
    sha256: "e9d61baa01d97e4cc705b662c5e8bbf3fa98128073b2ab8f0dae6f448871f4b8",
    signingCertSha256: "b7392e70a4d039a74eb747fcd1fb50a7fa489acc712e4c17a87046d6c54149d5",
    minAndroid: "8.0",
    version: "1.2.0",
  },
  {
    variant: "modern",
    url: "https://madrasti-azure.vercel.app/downloads/madrasti-modern-1.2.0.apk",
    sizeMiB: 40.7,
    sha256: "82d0e4c0ba5cc16b203db07c8134225bb7f1211d6eed0e54c3b740026129fb70",
    signingCertSha256: "b7392e70a4d039a74eb747fcd1fb50a7fa489acc712e4c17a87046d6c54149d5",
    minAndroid: "11",
    version: "1.2.0",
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
 * Exact hostnames an APK download URL may use. No wildcards and no
 * subdomain inheritance: a lookalike or a tenant subdomain of a
 * listed host is refused. Path rules per host live in
 * isAllowedApkUrl.
 */
export const ALLOWED_APK_HOSTS = [
  // The project's own deployment, serving the APKs as static files
  // under /downloads/.
  "madrasti-azure.vercel.app",
  // The project repository's GitHub Releases (path-pinned below to
  // this repository only — any other account/repo on github.com is
  // refused). The signed-asset redirect host is deliberately not
  // listed: its paths cannot be pinned to this repository, so a
  // direct link there could serve any repository's APK (pentest3-20).
  "github.com",
] as const;

const GITHUB_RELEASE_PATH_PREFIX =
  "/hazembabiker-2004/madrasti-school-management/releases/download/";

/**
 * True only for an https .apk URL on an allowlisted host (exact
 * hostname, no credentials, no whitespace, default port), with the
 * per-host path pin: /downloads/ on the project deployment, this
 * repository's release-download path on github.com.
 */
export function isAllowedApkUrl(url: string | null | undefined): boolean {
  if (!url || !isHttpsUrl(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.port !== "" || !/\.apk$/i.test(parsed.pathname)) return false;
  switch (parsed.hostname) {
    case "madrasti-azure.vercel.app":
      return parsed.pathname.startsWith("/downloads/");
    case "github.com":
      return parsed.pathname.startsWith(GITHUB_RELEASE_PATH_PREFIX);
    default:
      return false;
  }
}

/**
 * Simultaneous-publication guard: the set must be exactly the two
 * variants (one lite, one modern — no empty, single or duplicated
 * set), every variant valid, every published URL on the APK host
 * allowlist, and either all published or none.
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
  if (!downloads.every((download) => download.url === null || isAllowedApkUrl(download.url)))
    return false;
  const published = downloads.filter(isPublishedDownload);
  if (published.length === 0) return true;
  if (published.length !== downloads.length) return false;
  // Cross-variant identity (wave333 supply-4): both variants are the
  // same app release, so version and signing certificate must match
  // exactly, the files must differ, and each URL basename must be the
  // canonical madrasti-<variant>-<version>.apk with no query/fragment
  // (a renamed or swapped file cannot publish under the other label).
  const [first, second] = published as [AndroidDownload, AndroidDownload];
  if (first.version !== second.version) return false;
  if (first.signingCertSha256 !== second.signingCertSha256) return false;
  if (first.sha256 === second.sha256 || first.url === second.url) return false;
  return published.every((download) => {
    const parsed = new URL(download.url as string);
    return (
      parsed.search === "" &&
      parsed.hash === "" &&
      parsed.pathname.endsWith(`/madrasti-${download.variant}-${download.version}.apk`)
    );
  });
}
