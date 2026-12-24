/**
 * Optional Captcha for Supabase Auth in the mobile app, mirroring the web
 * contract (src/lib/captcha.ts).
 *
 * With EXPO_PUBLIC_CAPTCHA_URL unset, nothing renders and sign-in goes out
 * exactly as before. When set, it must point at the web app's /captcha page
 * on the production domain (where the provider widget and site key live);
 * the app opens it in an auth browser session and the solved token returns
 * through the fixed madrasti://captcha redirect. Enable Captcha on the
 * Supabase server only after this configuration ships in a build users
 * actually run — enabling it first would break sign-in for older builds.
 */

export const CAPTCHA_REDIRECT = "madrasti://captcha";

export type CaptchaState = { kind: "off" } | { kind: "on"; url: string } | { kind: "invalid" };

export function parseCaptchaUrl(value: string | undefined): CaptchaState {
  const url = value?.trim() ?? "";
  if (!url) return { kind: "off" };
  try {
    const parsed = new URL(url);
    // The token page must be ours over HTTPS at exactly /captcha
    // (V-08): a configuration pointing at any other path, carrying
    // credentials or a preset query/hash, is a broken configuration
    // reported as such instead of silently disabling or leaking the
    // solved token to an unexpected page.
    if (
      parsed.protocol !== "https:" ||
      parsed.pathname !== "/captcha" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return { kind: "invalid" };
    }
    return { kind: "on", url: parsed.toString() };
  } catch {
    return { kind: "invalid" };
  }
}

/** One-time state binding a captcha round-trip to this attempt (V-08). */
export const CAPTCHA_STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function captchaUrlWithState(url: string, state: string): string | null {
  if (!CAPTCHA_STATE_RE.test(state)) return null;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set("state", state);
    return parsed.toString();
  } catch {
    return null;
  }
}

export function expoCaptchaState(): CaptchaState {
  return parseCaptchaUrl(process.env.EXPO_PUBLIC_CAPTCHA_URL);
}

/**
 * Extracts the token from the madrasti://captcha?token=… redirect.
 * When expectedState is given (the app always sends one), the redirect
 * must echo it exactly, so a token solved in some other context --
 * or injected through the custom scheme -- is not accepted.
 */
export function captchaTokenFromRedirect(
  url: string,
  expectedState?: string | null,
): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "madrasti:" || parsed.hostname !== "captcha") return null;
    if (expectedState != null) {
      if (!CAPTCHA_STATE_RE.test(expectedState)) return null;
      if (parsed.searchParams.get("state") !== expectedState) return null;
    }
    const token = parsed.searchParams.get("token")?.trim();
    return token ? token : null;
  } catch {
    return null;
  }
}

/**
 * The options fragment Supabase Auth expects. Absent token (Captcha off)
 * yields undefined so the call is byte-for-byte the pre-Captcha call.
 */
export function captchaOptions(token: string | null): { captchaToken: string } | undefined {
  return token ? { captchaToken: token } : undefined;
}
