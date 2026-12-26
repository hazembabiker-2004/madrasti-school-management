/**
 * Optional Captcha for Supabase Auth in the mobile app, mirroring the web
 * contract (src/lib/captcha.ts).
 *
 * With EXPO_PUBLIC_CAPTCHA_URL unset, nothing renders and sign-in goes out
 * exactly as before. When set, it must be exactly the web app's /captcha
 * page on the pinned production host (pentest3 #14) -- any other host,
 * even over HTTPS, is a broken configuration, so a stray or copied
 * environment can never send users to solve a Captcha on a page we do not
 * control and harvest the token. The app opens it in an auth browser
 * session and the solved token returns through the fixed
 * madrasti://captcha redirect. That custom scheme is NOT verified: any
 * installed app can claim it (pentest3 #9), so the token is accepted only
 * when it echoes the one-time, high-entropy state of the attempt that
 * asked, exactly once, in a strictly-shaped redirect. A verified HTTPS
 * App Link / Universal Link return would remove the scheme-claim risk,
 * but that needs the production domain's association files plus a store
 * build carrying the entitlement -- an operator/domain step, documented
 * here rather than silently assumed. Enable Captcha on the Supabase
 * server only after this configuration ships in a build users actually
 * run — enabling it first would break sign-in for older builds.
 */

export const CAPTCHA_REDIRECT = "madrasti://captcha";

/** The only host allowed to serve the Captcha page (production site). */
export const CAPTCHA_HOST = "madrasti-azure.vercel.app";

export type CaptchaState = { kind: "off" } | { kind: "on"; url: string } | { kind: "invalid" };

export function parseCaptchaUrl(value: string | undefined): CaptchaState {
  const url = value?.trim() ?? "";
  if (!url) return { kind: "off" };
  try {
    const parsed = new URL(url);
    // The token page must be ours: pinned host, HTTPS, default port,
    // exactly /captcha, no credentials or preset query/hash (V-08,
    // pentest3 #14). Anything else is a broken configuration reported
    // as such instead of silently disabling or leaking the solved
    // token to an unexpected page. Moving to a custom domain is a
    // deliberate code change to CAPTCHA_HOST, not an env-only edit.
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== CAPTCHA_HOST ||
      parsed.port !== "" ||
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

/**
 * One-time state binding a captcha round-trip to this attempt (V-08,
 * pentest3 #9). At least 32 URL-safe characters: the screens generate a
 * random UUID (36 chars, 122 bits) via expo-crypto; anything shorter is
 * not enough entropy to keep another app that claims madrasti:// from
 * guessing or replaying a binding.
 */
export const CAPTCHA_STATE_RE = /^[A-Za-z0-9_-]{32,64}$/;

/** A solved token older than this is not accepted for a new attempt. */
export const CAPTCHA_ATTEMPT_MAX_AGE_MS = 5 * 60 * 1000;

export function isCaptchaAttemptFresh(issuedAtMs: number, nowMs: number): boolean {
  return (
    Number.isFinite(issuedAtMs) &&
    Number.isFinite(nowMs) &&
    nowMs >= issuedAtMs &&
    nowMs - issuedAtMs <= CAPTCHA_ATTEMPT_MAX_AGE_MS
  );
}

export function captchaUrlWithState(url: string, state: string): string | null {
  if (!CAPTCHA_STATE_RE.test(state)) return null;
  // Only ever attach state to the pinned page, never to an arbitrary URL.
  if (parseCaptchaUrl(url).kind !== "on") return null;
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

function statesEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Extracts the token from the madrasti://captcha?token=…&state=…
 * redirect. The expected one-time state is mandatory (pentest3 #9):
 * a redirect without it, with a different one, with duplicated or
 * extra parameters, a fragment, credentials, a port or a sub-path is
 * refused, so a token solved in some other context -- or injected
 * through the unverified custom scheme by another app -- is not
 * accepted. Callers must generate a fresh state per attempt, pass it
 * here exactly once, and discard it (and the token) after the auth
 * call, success or failure.
 */
export function captchaTokenFromRedirect(
  url: string,
  expectedState?: string | null,
): string | null {
  if (!expectedState || !CAPTCHA_STATE_RE.test(expectedState)) return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "madrasti:" ||
      parsed.hostname !== "captcha" ||
      parsed.username ||
      parsed.password ||
      parsed.port !== "" ||
      (parsed.pathname !== "" && parsed.pathname !== "/") ||
      parsed.hash
    ) {
      return null;
    }
    const keys = [...parsed.searchParams.keys()];
    if (keys.length !== 2 || !keys.includes("token") || !keys.includes("state")) return null;
    const state = parsed.searchParams.get("state");
    if (!state || !statesEqual(state, expectedState)) return null;
    const token = parsed.searchParams.get("token") ?? "";
    // Provider tokens are opaque URL-safe-ish strings; whitespace or
    // control characters mean this did not come from the provider page.
    if (token.length < 10 || token.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(token)) {
      return null;
    }
    return token;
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
