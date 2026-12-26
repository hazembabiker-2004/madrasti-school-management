/**
 * Optional Captcha for Supabase Auth (sign-in, password reset).
 *
 * The widget code ships behind configuration only: with neither
 * VITE_CAPTCHA_PROVIDER nor VITE_CAPTCHA_SITE_KEY set, nothing renders, no
 * provider script loads, and auth calls go out exactly as before — so this
 * code can land long before Captcha is enabled on the server. The safe
 * enablement order is: set both variables (provider + public site key) in
 * the deployment, verify the widget renders, and only then enable Captcha
 * in the Supabase dashboard with the matching secret. Enabling it on the
 * server first would break sign-in for every client without a token.
 *
 * A half-set configuration (provider without site key, or an unknown
 * provider) is treated as broken, not as "off": silently dropping a
 * Captcha the operator meant to enable would be worse than a clear
 * configuration error on the sign-in form.
 */

export type CaptchaProvider = "hcaptcha" | "turnstile";

export type CaptchaConfig = { provider: CaptchaProvider; siteKey: string };

export type CaptchaState =
  { kind: "off" } | { kind: "on"; config: CaptchaConfig } | { kind: "invalid" };

export function parseCaptchaConfig(
  provider: string | undefined,
  siteKey: string | undefined,
): CaptchaState {
  const name = provider?.trim().toLowerCase() ?? "";
  const key = siteKey?.trim() ?? "";
  if (!name && !key) return { kind: "off" };
  if ((name === "hcaptcha" || name === "turnstile") && key) {
    return { kind: "on", config: { provider: name, siteKey: key } };
  }
  return { kind: "invalid" };
}

/** Web configuration from build-time environment (names only in .env.example). */
export function webCaptchaState(): CaptchaState {
  return parseCaptchaConfig(
    import.meta.env["VITE_CAPTCHA_PROVIDER"] as string | undefined,
    import.meta.env["VITE_CAPTCHA_SITE_KEY"] as string | undefined,
  );
}

/**
 * The options fragment Supabase Auth expects. Absent token (Captcha off)
 * yields undefined so the call is byte-for-byte the pre-Captcha call.
 */
export function captchaOptions(token: string | null): { captchaToken: string } | undefined {
  return token ? { captchaToken: token } : undefined;
}

/**
 * One-time state binding the mobile Captcha round-trip (pentest3 #9).
 * The Expo app generates a random UUID per attempt and now refuses any
 * madrasti://captcha redirect that does not echo it exactly, because
 * the custom scheme is unverified -- any installed app can claim it.
 * The /captcha page must therefore echo a well-formed state and must
 * never redirect a token without one; captchaRedirectUrl is the single
 * builder for that return URL (null = do not redirect). A verified
 * HTTPS App Link return would remove the scheme-claim risk entirely,
 * but needs domain association files and a store build: an operator
 * step, not something this page can assume.
 */
export const CAPTCHA_STATE_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function isValidCaptchaState(state: string | null | undefined): state is string {
  return typeof state === "string" && CAPTCHA_STATE_RE.test(state);
}

export function captchaRedirectUrl(token: string, state: string | null | undefined): string | null {
  if (!isValidCaptchaState(state)) return null;
  // eslint-disable-next-line no-control-regex -- control characters are the point
  if (token.length < 10 || token.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(token)) {
    return null;
  }
  return `madrasti://captcha?token=${encodeURIComponent(token)}&state=${encodeURIComponent(state)}`;
}

const SCRIPT_URL: Record<CaptchaProvider, string> = {
  hcaptcha: "https://js.hcaptcha.com/1/api.js?render=explicit",
  turnstile: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
};

/**
 * CSP sources the configured provider needs, and nothing when Captcha is
 * off or misconfigured. This map is the single link between the widget
 * configuration above and src/lib/security-headers.ts: enabling a
 * provider in the build automatically (and only then) admits its
 * origins. Turnstile is pinned to its one documented host. hCaptcha's
 * own CSP guidance requires the apex + subdomain wildcard in all four
 * directives and explicitly warns against hard-coding an asset
 * subdomain, which varies by region/time.
 */
export type CaptchaCspSources = {
  script: string[];
  frame: string[];
  style: string[];
  connect: string[];
};

const CAPTCHA_CSP: Record<CaptchaProvider, CaptchaCspSources> = {
  hcaptcha: {
    script: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
    frame: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
    style: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
    connect: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
  },
  turnstile: {
    script: ["https://challenges.cloudflare.com"],
    frame: ["https://challenges.cloudflare.com"],
    style: [],
    connect: [],
  },
};

export function captchaCspSources(state: CaptchaState): CaptchaCspSources {
  if (state.kind !== "on") return { script: [], frame: [], style: [], connect: [] };
  return CAPTCHA_CSP[state.config.provider];
}

type CaptchaApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  reset: (widgetId: string) => void;
  remove?: (widgetId: string) => void;
};

declare global {
  interface Window {
    hcaptcha?: CaptchaApi;
    turnstile?: CaptchaApi;
  }
}

function providerApi(provider: CaptchaProvider): CaptchaApi | undefined {
  return window[provider];
}

const scriptLoads = new Map<CaptchaProvider, Promise<CaptchaApi>>();

/** Loads the provider script once; only ever called when configured. */
export function loadCaptchaApi(provider: CaptchaProvider): Promise<CaptchaApi> {
  const existing = providerApi(provider);
  if (existing) return Promise.resolve(existing);
  const pending = scriptLoads.get(provider);
  if (pending) return pending;
  const load = new Promise<CaptchaApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL[provider];
    script.async = true;
    script.onload = () => {
      const api = providerApi(provider);
      if (api) resolve(api);
      else reject(new Error(`captcha provider ${provider} did not initialise`));
    };
    script.onerror = () => {
      scriptLoads.delete(provider);
      reject(new Error(`captcha provider ${provider} failed to load`));
    };
    document.head.appendChild(script);
  });
  scriptLoads.set(provider, load);
  return load;
}

export type CaptchaWidget = { reset: () => void; destroy: () => void };

/**
 * Renders the widget into `container`. Tokens are single-use: the caller
 * resets after every auth attempt (success or failure) and treats expiry
 * or provider errors as "no token" via onToken(null).
 */
export async function renderCaptcha(
  container: HTMLElement,
  config: CaptchaConfig,
  onToken: (token: string | null) => void,
): Promise<CaptchaWidget> {
  const api = await loadCaptchaApi(config.provider);
  const widgetId = api.render(container, {
    sitekey: config.siteKey,
    callback: (token) => onToken(token),
    "expired-callback": () => onToken(null),
    "error-callback": () => onToken(null),
  });
  return {
    reset: () => {
      onToken(null);
      api.reset(widgetId);
    },
    destroy: () => api.remove?.(widgetId),
  };
}
