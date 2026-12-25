/**
 * Direct Android package (APK) download for the public download page.
 *
 * `null` until integration fills this in with the URL of a verified APK
 * build. While it is `null` the download page shows an honest
 * "in preparation" state instead of a download button — never point
 * this at a placeholder or an unverified file.
 */
export const APK_DOWNLOAD_URL: string | null = null;
