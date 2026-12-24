import type { Ctx } from "@/lib/session";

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
 * First sight of a session (previousUserId null) and token refreshes for
 * the same user keep the cache; the login page clears it on sign-in.
 */
export function sessionIdentityChanged(
  previousUserId: string | null,
  nextUserId: string | null,
): boolean {
  return previousUserId !== null && previousUserId !== nextUserId;
}

/**
 * Remembers the last session identity seen, independent of any component's
 * mount cycle. `RequireAuth` keeps one instance at module level: if the gate
 * unmounts (e.g. the visitor sits on /login) while account A's rows are
 * cached, and account B signs in from another tab, the gate's first remount
 * still compares B against A and drops the cache instead of treating B as a
 * first sight. `observe` returns true when the cache must be dropped.
 */
export function createSessionIdentityTracker() {
  let knownUserId: string | null = null;
  return {
    observe(nextUserId: string | null): boolean {
      const changed = sessionIdentityChanged(knownUserId, nextUserId);
      knownUserId = nextUserId;
      return changed;
    },
  };
}

export function isAlreadyClaimed(error: unknown): boolean {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.includes("ALREADY_CLAIMED");
}
