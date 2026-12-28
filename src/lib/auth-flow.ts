import type { Ctx } from "@/lib/session";

/**
 * Canonical minimum length for a *new* password. Mirrors
 * `minimum_password_length` in supabase/config.toml (pinned by
 * src/test/auth-config.test.ts); every set-password form must use this
 * value so the client never accepts what the server will reject.
 * Sign-in deliberately does not enforce it (see validateLogin): accounts
 * created before the policy may hold shorter passwords; the set-password
 * screen (/set-password) is where a new password is chosen and enforced.
 */
export const MIN_PASSWORD_LENGTH = 10;

/** Where a visitor belongs, given session + database context. Pure for testing. */
export type Destination = "/login" | "/setup" | "/dashboard";

export function destinationFor(
  hasSession: boolean,
  ctx: Pick<Ctx, "needs_setup"> | null,
): Destination {
  if (!hasSession) return "/login";
  if (ctx?.needs_setup) return "/setup";
  return "/dashboard";
}

/**
 * True only for a genuine Supabase configuration failure thrown while
 * constructing the public client: missing environment variables, a key
 * that is not publishable/anon (assertPublicSupabaseKey in
 * integrations/supabase/client.ts), or a project-guard rejection
 * (integrations/supabase/project-guard.ts). Those need the platform
 * administrator, so the entry route shows the configuration alert.
 * Everything else — a transient network failure, an expired or
 * unrefreshable session, a storage hiccup — is not a configuration
 * problem and must never raise that alert; the entry route sends the
 * visitor to /login, which handles the retry. Matching is deliberately
 * limited to the exact configuration messages those guards throw, so a
 * backend or network error that merely mentions Supabase stays transient.
 */
const SUPABASE_CONFIG_ERROR =
  /Missing Supabase environment variable|not the anon key was configured for a public client|not a publishable \(sb_publishable_|secret Supabase key \(sb_secret_.*\) was configured for a public client|Supabase URL is not a valid URL|Supabase URL points at a local host in a production build|Supabase URL points at project|Supabase URL must use https for the hosted project|Missing expected Supabase project ref/i;

export function isSupabaseConfigError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown } | null)?.message === "string"
        ? ((error as { message: string }).message as string)
        : "";
  return SUPABASE_CONFIG_ERROR.test(message);
}

export type LoginErrors = { email?: "invalidEmail"; password?: "shortPassword" };

export function validateLogin(email: string, password: string): LoginErrors {
  const errors: LoginErrors = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "invalidEmail";
  // Typo guard only, not the password policy: the server verifies the
  // credential, and pre-policy passwords shorter than MIN_PASSWORD_LENGTH
  // must still be able to sign in.
  if (password.length < 6) errors.password = "shortPassword";
  return errors;
}

export type NewPasswordErrors = {
  password?: "passwordTooShort";
  confirm?: "passwordMismatch";
};

/** Validation for choosing a new password (invite / recovery landing). */
export function validateNewPassword(password: string, confirm: string): NewPasswordErrors {
  const errors: NewPasswordErrors = {};
  if (password.length < MIN_PASSWORD_LENGTH) errors.password = "passwordTooShort";
  if (confirm !== password) errors.confirm = "passwordMismatch";
  return errors;
}

/**
 * Only a confirmed e-mail may decide invitations. Consent itself is
 * explicit per organization (PendingInvitations); this gate never
 * accepts anything on its own (wave324 vuln 7).
 */
export function mayAcceptInvitations(
  user: { email_confirmed_at?: string | null } | null | undefined,
): boolean {
  return Boolean(user?.email_confirmed_at);
}

/**
 * Cached query data (context, permissions, tenant rows) is keyed without a
 * user id, so it must be dropped when a known session identity ends or is
 * replaced: sign-out, expiry, or a different person on a shared device.
 */
export function sessionIdentityChanged(
  previousUserId: string | null,
  nextUserId: string | null,
): boolean {
  return previousUserId !== null && previousUserId !== nextUserId;
}

/**
 * Last session identity observed in this page load. `undefined` means no
 * identity has been observed yet, so any cache already present has an
 * unconfirmed source and cannot be trusted to belong to the next user.
 */
export type KnownIdentity = string | null | undefined;

/**
 * Whether observing `nextUserId` requires dropping the query cache:
 * - same identity (including token refresh): keep;
 * - a known identity ended or was replaced: always drop;
 * - first observation, or signed-out to signed-in: drop only if the cache
 *   already holds data whose owner is unconfirmed (e.g. account A signed
 *   in from another tab while this tab sat on /login, then the visitor
 *   navigated here manually - the first RequireAuth mount must not serve
 *   A's cached context to B). An empty cache needs no clearing, which
 *   keeps the normal login flow (login page already cleared) churn-free.
 */
export function shouldClearCache(
  previousUserId: KnownIdentity,
  nextUserId: string | null,
  cacheHasData: boolean,
): boolean {
  if (previousUserId === nextUserId) return false;
  if (typeof previousUserId === "string") return true;
  return cacheHasData;
}

export type SessionIdentityTracker = {
  /** Record an observed identity; returns whether the cache must be dropped. */
  observe: (nextUserId: string | null, cacheHasData: boolean) => boolean;
  /** Mark a required cache drop as completed by the caller. */
  confirmCleared: () => void;
  /** Record an identity whose cache was already cleared by the caller. */
  record: (nextUserId: string | null) => void;
  current: () => KnownIdentity;
};

export function createSessionIdentityTracker(): SessionIdentityTracker {
  let known: KnownIdentity = undefined;
  // A required drop that has not completed yet. Until it does, even a
  // repeat observation of the new identity must keep clearing (and stay
  // hidden): the cache may still hold the previous account's rows, e.g.
  // when a duplicate auth event or a remount supersedes the observation
  // that started cancelling.
  let clearPending = false;
  return {
    observe(nextUserId, cacheHasData) {
      const clear =
        (clearPending && nextUserId === known) || shouldClearCache(known, nextUserId, cacheHasData);
      known = nextUserId;
      clearPending = clear;
      return clear;
    },
    confirmCleared() {
      clearPending = false;
    },
    record(nextUserId) {
      known = nextUserId;
      clearPending = false;
    },
    current() {
      return known;
    },
  };
}

/**
 * Page-load-wide identity tracker, deliberately outside any component's
 * lifecycle: RequireAuth unmounts on /login, so a component-local ref
 * forgets account A and the next mount cannot tell that B replaced A.
 * The login page and sign-out record into the same tracker after they
 * clear the cache themselves.
 */
export const sessionIdentityTracker = createSessionIdentityTracker();

export type GenerationGuard = {
  /** Start a new generation and return its token. */
  next: () => number;
  /** True only for the most recently started generation. */
  isCurrent: (generation: number) => boolean;
  /** Supersede every generation started so far (effect cleanup). */
  invalidate: () => void;
};

/**
 * Sequence guard for racing session observations: the initial getSession()
 * snapshot and onAuthStateChange events resolve out of order, so a stale
 * result must neither revive the gate after sign-out nor evict a fresh
 * session. Tokens are taken when an observation *starts*, so any event
 * that arrives while getSession() is in flight supersedes its snapshot.
 */
export function createGenerationGuard(): GenerationGuard {
  let generation = 0;
  return {
    next() {
      generation += 1;
      return generation;
    },
    isCurrent(candidate) {
      return candidate === generation;
    },
    invalidate() {
      generation += 1;
    },
  };
}

export function isAlreadyClaimed(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.includes("ALREADY_CLAIMED");
}

/**
 * True when Supabase refused a password update until the user
 * reauthenticates (secure password change: session older than the
 * recent-sign-in window). The caller then sends a reauthentication
 * code (auth.reauthenticate) and retries updateUser with it as nonce.
 */
export function isReauthenticationRequired(error: unknown): boolean {
  const e = (error ?? {}) as { message?: unknown; code?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  const code = typeof e.code === "string" ? e.code : "";
  return (
    code === "reauthentication_needed" ||
    /reauthentication (is )?(required|needed)|requires reauthentication/i.test(message)
  );
}

const SCRUB_PATHS = new Set(["/login", "/setup"]);
const SCRUB_PARAMS = [
  "access_token",
  "refresh_token",
  "code",
  "token_hash",
  "token",
  "otp",
  "nonce",
  "state",
  "error",
  "error_code",
  "error_description",
] as const;

/**
 * Credential parameters have no business on /login or /setup (the one
 * credential landing page is /set-password, which scrubs itself):
 * a recovery/invite link misdirected or pasted there would otherwise
 * sit in the address bar, history, and any same-origin Referer.
 * Returns the cleaned path+query+fragment to replaceState with, or
 * null when the URL carries nothing credential-shaped. Benign
 * parameters survive; the link `type` goes with its credential.
 */
export function credentialScrubbedUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!SCRUB_PATHS.has(parsed.pathname)) return null;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const hadCredential = SCRUB_PARAMS.some(
    (name) => parsed.searchParams.has(name) || fragment.has(name),
  );
  if (!hadCredential) return null;
  for (const name of SCRUB_PARAMS) {
    parsed.searchParams.delete(name);
    fragment.delete(name);
  }
  parsed.searchParams.delete("type");
  fragment.delete("type");
  const query = parsed.searchParams.toString();
  const hash = fragment.toString();
  return `${parsed.pathname}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

/** Scrub credential parameters from the current /login or /setup URL. */
export function scrubCredentialUrl(): void {
  if (typeof window === "undefined") return;
  const cleaned = credentialScrubbedUrl(window.location.href);
  if (cleaned) window.history.replaceState(null, "", cleaned);
}

/**
 * Set-password return links (V-01). The web client runs with
 * detectSessionInUrl disabled, so a credential in the URL is consumed
 * only here, only on /set-password, and only in the exact shapes
 * Supabase Auth mints:
 * - implicit invite/recovery: access+refresh tokens in the fragment
 *   with type=invite|recovery (admin-generated invitations keep
 *   working; tokens in the query are refused, they leak into logs);
 * - PKCE recovery: ?code= in the query (exchange needs the verifier
 *   this browser stored when the reset was requested, so a foreign
 *   code is useless here);
 * - token-hash invite/recovery: ?token_hash=…&type=invite|recovery.
 * Anything else -- wrong path, wrong type, mixed credential kinds,
 * duplicated parameters, error parameters, credentials in the wrong
 * URL component -- is not a credential link and must never create or
 * replace a session.
 */
export type AuthLinkType = "invite" | "recovery";

export type SetPasswordLink =
  | { kind: "code"; code: string; type: AuthLinkType | null }
  | { kind: "tokenHash"; tokenHash: string; type: AuthLinkType };

const CREDENTIAL_PARAMS = ["access_token", "refresh_token", "code", "token_hash"] as const;

function singleParam(params: URLSearchParams, name: string): string | null | undefined {
  const values = params.getAll(name);
  if (values.length > 1) return undefined;
  return values[0] ?? null;
}

function linkType(value: string | null | undefined): AuthLinkType | null | undefined {
  if (value === null) return null;
  if (value === "invite" || value === "recovery") return value;
  return undefined;
}

function credentialValue(value: string | null | undefined, maxLength: number): string | null {
  if (!value || value.length > maxLength || /\s/.test(value)) return null;
  return value;
}

export function parseSetPasswordLink(url: string | null | undefined): SetPasswordLink | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) return null;
  if (parsed.username || parsed.password || parsed.pathname !== "/set-password") return null;
  const query = parsed.searchParams;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  for (const name of ["error", "error_code", "error_description"]) {
    if (query.has(name) || fragment.has(name)) return null;
  }
  const fromQuery = Object.fromEntries(
    CREDENTIAL_PARAMS.map((name) => [name, singleParam(query, name)]),
  ) as Record<(typeof CREDENTIAL_PARAMS)[number], string | null | undefined>;
  const fromFragment = Object.fromEntries(
    CREDENTIAL_PARAMS.map((name) => [name, singleParam(fragment, name)]),
  ) as Record<(typeof CREDENTIAL_PARAMS)[number], string | null | undefined>;
  if ([...Object.values(fromQuery), ...Object.values(fromFragment)].includes(undefined)) {
    return null;
  }
  const queryType = linkType(singleParam(query, "type"));
  const fragmentType = linkType(singleParam(fragment, "type"));
  if (queryType === undefined || fragmentType === undefined) return null;
  if (queryType && fragmentType && queryType !== fragmentType) return null;
  const type = fragmentType ?? queryType;

  // Session tokens in a link (fragment or query) are bearer credentials
  // any app/browser history can harvest: rejected outright, exactly as
  // in Expo. Only PKCE code and token_hash links are consumed; invite
  // and recovery templates must generate token_hash links.
  if (
    fromFragment.access_token ||
    fromFragment.refresh_token ||
    fromQuery.access_token ||
    fromQuery.refresh_token ||
    fromFragment.code
  ) {
    return null;
  }
  const code = credentialValue(fromQuery.code, 512);
  if (fromQuery.code) {
    if (!code || fromQuery.token_hash || fromFragment.token_hash) return null;
    return { kind: "code", code, type };
  }
  const tokenHash = credentialValue(fromQuery.token_hash, 512);
  if (fromQuery.token_hash || fromFragment.token_hash) {
    if (!tokenHash || !type || fromFragment.token_hash) return null;
    return { kind: "tokenHash", tokenHash, type };
  }
  return null;
}

/**
 * True when a /set-password URL carries anything credential-shaped,
 * valid or not -- the page scrubs it from the address bar either way
 * and reports a failed link instead of silently ignoring it.
 */
export function looksLikeSetPasswordCredential(url: string | null | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.pathname !== "/set-password") return false;
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  return [...CREDENTIAL_PARAMS, "error", "error_code", "error_description"].some(
    (name) => parsed.searchParams.has(name) || fragment.has(name),
  );
}

export type AuthTokenIdentity = { userId: string; email: string | null };

/**
 * Identity claims from an access token, UNVERIFIED: used only to show
 * whose account a link would sign in and to detect an identity change
 * before replacing a session. The server still validates the token
 * in setSession, and callers re-check the returned user against this.
 */
export function decodeAuthTokenIdentity(
  accessToken: string | null | undefined,
): AuthTokenIdentity | null {
  if (!accessToken) return null;
  const parts = accessToken.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as {
      sub?: unknown;
      email?: unknown;
    };
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return {
      userId: payload.sub,
      email: typeof payload.email === "string" && payload.email ? payload.email : null,
    };
  } catch {
    return null;
  }
}

/**
 * A credential link is consumed only after explicit confirmation,
 * unless it provably belongs to the account already signed in. That
 * covers the signed-out victim too: an attacker's invite/recovery
 * link must show whose account it would sign in (or that the account
 * is unknown, for a PKCE code / token hash) before any session is
 * created or replaced -- session fixation cannot ride on the form
 * merely displaying an e-mail after the fact.
 */
export function authLinkNeedsConfirmation(
  existingUserId: string | null | undefined,
  incoming: AuthTokenIdentity | null,
): boolean {
  return !existingUserId || !incoming || incoming.userId !== existingUserId;
}
