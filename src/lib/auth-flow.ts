import type { Ctx } from "@/lib/session";

/**
 * Canonical minimum length for a *new* password. Mirrors
 * `minimum_password_length` in supabase/config.toml (pinned by
 * src/test/auth-config.test.ts); every set-password form must use this
 * value so the client never accepts what the server will reject.
 * Sign-in deliberately does not enforce it (see validateLogin): accounts
 * created before the policy may hold shorter passwords, and there is no
 * password-reset screen yet to recover them through.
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

/** Invitations are only claimed for a confirmed email (see progress/security notes). */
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
