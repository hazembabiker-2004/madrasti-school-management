import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  authLinkNeedsConfirmation,
  createGenerationGuard,
  decodeAuthTokenIdentity,
  looksLikeSetPasswordCredential,
  parseSetPasswordLink,
  createSessionIdentityTracker,
  destinationFor,
  isAlreadyClaimed,
  isSupabaseConfigError,
  mayAcceptInvitations,
  MIN_PASSWORD_LENGTH,
  sessionIdentityChanged,
  shouldClearCache,
  validateLogin,
  validateNewPassword,
} from "@/lib/auth-flow";

describe("destinationFor", () => {
  it("sends signed-out visitors to login", () => {
    expect(destinationFor(false, null)).toBe("/login");
    expect(destinationFor(false, { needs_setup: true })).toBe("/login");
  });
  it("sends signed-in users to setup only while the platform needs it", () => {
    expect(destinationFor(true, { needs_setup: true })).toBe("/setup");
    expect(destinationFor(true, { needs_setup: false })).toBe("/dashboard");
    expect(destinationFor(true, null)).toBe("/dashboard");
  });
});

describe("isSupabaseConfigError", () => {
  it("recognises genuine configuration failures from the client guards", () => {
    for (const message of [
      "Missing Supabase environment variable(s): SUPABASE_URL. Set them in the environment configuration.",
      "A legacy Supabase JWT key that is not the anon key was configured for a public client.",
      "The Supabase key configured for a public client is not a publishable (sb_publishable_…) or legacy anon key. Refusing to start; fix the Supabase environment configuration.",
      "A secret Supabase key (sb_secret_…) was configured for a public client. Use the publishable key in browser/mobile builds; secret keys are server-only.",
      "Supabase URL is not a valid URL. Check the Supabase environment configuration.",
      'Supabase URL points at project "bbbbbbbbbbbbbbbbbbbb", expected "aaaaaaaaaaaaaaaaaaaa". Refusing to start against the wrong project; fix the Supabase environment configuration.',
      "Supabase URL points at a local host in a production build. Refusing to start; fix the Supabase environment configuration.",
      "Supabase URL must use https for the hosted project.",
      "Missing expected Supabase project ref in the environment configuration (VITE_EXPECTED_SUPABASE_PROJECT_REF / SUPABASE_PROJECT_REF / EXPO_PUBLIC_EXPECTED_SUPABASE_PROJECT_REF). Refusing to start against an unverified project; set it in the deployment environment.",
    ]) {
      expect(isSupabaseConfigError(new Error(message)), message).toBe(true);
      expect(isSupabaseConfigError({ message }), message).toBe(true);
    }
  });

  it("treats transient network and session failures as not configuration", () => {
    for (const error of [
      new Error("Failed to fetch"),
      new TypeError("Network request failed"),
      new Error("AuthRetryableFetchError: fetch failed"),
      { message: "Invalid Refresh Token: Refresh Token Not Found" },
      { message: "JWT expired" },
      new Error("The operation was aborted due to timeout"),
      null,
      undefined,
      "Failed to fetch",
      {},
    ]) {
      expect(isSupabaseConfigError(error)).toBe(false);
    }
  });
});

describe("validateLogin", () => {
  it("accepts a valid email and password", () => {
    expect(validateLogin("owner@school.edu", "secret1")).toEqual({});
  });
  it("flags invalid email and short password", () => {
    expect(validateLogin("not-an-email", "123")).toEqual({
      email: "invalidEmail",
      password: "shortPassword",
    });
  });
});

describe("invitation + claim guards", () => {
  it("only accepts invitations for confirmed emails", () => {
    expect(mayAcceptInvitations({ email_confirmed_at: "2026-12-23T00:00:00Z" })).toBe(true);
    expect(mayAcceptInvitations({ email_confirmed_at: null })).toBe(false);
    expect(mayAcceptInvitations(null)).toBe(false);
  });
  it("recognises ALREADY_CLAIMED backend errors", () => {
    expect(isAlreadyClaimed({ message: "ALREADY_CLAIMED" })).toBe(true);
    expect(isAlreadyClaimed(new Error("FORBIDDEN"))).toBe(false);
    expect(isAlreadyClaimed(null)).toBe(false);
  });
});

describe("sessionIdentityChanged", () => {
  it("drops the cache when a known session ends or is replaced", () => {
    expect(sessionIdentityChanged("user-a", null)).toBe(true);
    expect(sessionIdentityChanged("user-a", "user-b")).toBe(true);
  });
  it("keeps the cache on first sight and on same-user token refresh", () => {
    expect(sessionIdentityChanged(null, "user-a")).toBe(false);
    expect(sessionIdentityChanged(null, null)).toBe(false);
    expect(sessionIdentityChanged("user-a", "user-a")).toBe(false);
  });
});

describe("shouldClearCache", () => {
  it("always clears when a known identity ends or is replaced", () => {
    expect(shouldClearCache("user-a", null, false)).toBe(true);
    expect(shouldClearCache("user-a", "user-b", false)).toBe(true);
  });
  it("keeps the cache for the same identity and for signed-out repeats", () => {
    expect(shouldClearCache("user-a", "user-a", true)).toBe(false);
    expect(shouldClearCache(null, null, true)).toBe(false);
  });
  it("clears unconfirmed cache on first observation, keeps an empty one", () => {
    // F1: cache populated before any identity was observed in this page
    // load cannot be trusted to belong to the first user seen.
    expect(shouldClearCache(undefined, "user-b", true)).toBe(true);
    expect(shouldClearCache(undefined, "user-b", false)).toBe(false);
    expect(shouldClearCache(undefined, null, true)).toBe(true);
    expect(shouldClearCache(undefined, null, false)).toBe(false);
  });
  it("clears cache gathered while signed out before serving a new user", () => {
    expect(shouldClearCache(null, "user-b", true)).toBe(true);
    expect(shouldClearCache(null, "user-b", false)).toBe(false);
  });
});

describe("session identity tracker (F1: identity outlives the component)", () => {
  it("compares a later mount against the identity from before unmount", () => {
    const tracker = createSessionIdentityTracker();
    expect(tracker.current()).toBeUndefined();
    // Account A observed while RequireAuth was mounted; cache was empty.
    expect(tracker.observe("user-a", false)).toBe(false);
    // RequireAuth unmounts (visitor on /login); B signs in elsewhere and
    // the visitor navigates back manually. The remount must clear A's data.
    expect(tracker.observe("user-b", true)).toBe(true);
    expect(tracker.current()).toBe("user-b");
    tracker.confirmCleared();
    // Token refresh / remount for the same user keeps the cache.
    expect(tracker.observe("user-b", true)).toBe(false);
  });
  it("record() marks an identity whose cache the caller already cleared", () => {
    const tracker = createSessionIdentityTracker();
    tracker.record("user-a"); // login page cleared, then recorded
    expect(tracker.observe("user-a", true)).toBe(false);
    tracker.record(null); // sign-out cleared, then recorded
    expect(tracker.observe("user-b", false)).toBe(false);
    expect(tracker.observe(null, true)).toBe(true);
  });
});

describe("generation guard (F2: stale observations lose)", () => {
  it("only the newest generation is current", () => {
    const guard = createGenerationGuard();
    const stale = guard.next(); // getSession() snapshot starts
    const fresh = guard.next(); // sign-out event arrives meanwhile
    expect(guard.isCurrent(stale)).toBe(false);
    expect(guard.isCurrent(fresh)).toBe(true);
  });
  it("invalidate supersedes every outstanding generation", () => {
    const guard = createGenerationGuard();
    const pending = guard.next();
    guard.invalidate();
    expect(guard.isCurrent(pending)).toBe(false);
    expect(guard.isCurrent(guard.next())).toBe(true);
  });
});

describe("password policy", () => {
  it("pins the canonical minimum for new passwords", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
  });
  it("still lets pre-policy passwords attempt sign-in", () => {
    expect(validateLogin("owner@school.edu", "secret1")).toEqual({});
  });
});

describe("tracker pending clear", () => {
  it("keeps requiring a clear until the drop is confirmed", () => {
    const tracker = createSessionIdentityTracker();
    tracker.record("user-a");
    expect(tracker.observe("user-b", true)).toBe(true);
    // Duplicate event / remount for user-b while cancellation is still in
    // flight: the cache may still hold user-a rows, so clear again.
    expect(tracker.observe("user-b", true)).toBe(true);
    tracker.confirmCleared();
    expect(tracker.observe("user-b", true)).toBe(false);
  });
  it("record() settles a pending clear the caller performed itself", () => {
    const tracker = createSessionIdentityTracker();
    expect(tracker.observe("user-b", true)).toBe(true);
    tracker.record("user-b");
    expect(tracker.observe("user-b", true)).toBe(false);
  });
});

describe("validateNewPassword", () => {
  it("accepts a matching password at the policy length", () => {
    expect(validateNewPassword("0123456789", "0123456789")).toEqual({});
  });

  it("rejects short and mismatched passwords independently", () => {
    expect(validateNewPassword("short", "short")).toEqual({ password: "passwordTooShort" });
    expect(validateNewPassword("0123456789", "012345678x")).toEqual({
      confirm: "passwordMismatch",
    });
    expect(validateNewPassword("short", "other")).toEqual({
      password: "passwordTooShort",
      confirm: "passwordMismatch",
    });
  });
});

describe("set-password links (V-01 strict parsing)", () => {
  const origin = "https://school.example";
  it("rejects fragment session tokens, accepts PKCE code and token hash", () => {
    expect(
      parseSetPasswordLink(`${origin}/set-password#access_token=a&refresh_token=r&type=invite`),
    ).toBeNull();
    expect(
      parseSetPasswordLink(`${origin}/set-password#access_token=a&refresh_token=r&type=recovery`),
    ).toBeNull();
    expect(
      parseSetPasswordLink(`${origin}/set-password?access_token=a&refresh_token=r`),
    ).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?code=pkce-1`)).toEqual({
      kind: "code",
      code: "pkce-1",
      type: null,
    });
    expect(parseSetPasswordLink(`${origin}/set-password?token_hash=h&type=invite`)).toEqual({
      kind: "tokenHash",
      tokenHash: "h",
      type: "invite",
    });
    expect(parseSetPasswordLink("http://localhost:3000/set-password?code=dev")).toEqual({
      kind: "code",
      code: "dev",
      type: null,
    });
  });

  it("rejects wrong scheme/host shape, path and type", () => {
    expect(parseSetPasswordLink("http://school.example/set-password?code=x")).toBeNull();
    expect(parseSetPasswordLink(`${origin}/login?code=x`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password/?code=x`)).toBeNull();
    expect(
      parseSetPasswordLink(`${origin}/set-password#access_token=a&refresh_token=r&type=magiclink`),
    ).toBeNull();
    expect(
      parseSetPasswordLink(`${origin}/set-password#access_token=a&refresh_token=r`),
    ).toBeNull();
    expect(parseSetPasswordLink("https://user@school.example/set-password?code=x")).toBeNull();
    expect(parseSetPasswordLink("not a url")).toBeNull();
    expect(parseSetPasswordLink(null)).toBeNull();
  });

  it("rejects credentials in the wrong component, mixed or duplicated", () => {
    expect(
      parseSetPasswordLink(`${origin}/set-password?access_token=a&refresh_token=r&type=invite`),
    ).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password#code=x`)).toBeNull();
    expect(
      parseSetPasswordLink(
        `${origin}/set-password?code=x#access_token=a&refresh_token=r&type=invite`,
      ),
    ).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?code=x&code=y`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?token_hash=h`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?code=x&error=access_denied`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password#access_token=only&type=invite`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password`)).toBeNull();
  });

  it("rejects magic-link credentials in every shape (invite/recovery only)", () => {
    // The model is invite/recovery only: a magic link is broader than the
    // set-password form and must never create or replace a session here.
    expect(
      parseSetPasswordLink(`${origin}/set-password#access_token=a&refresh_token=r&type=magiclink`),
    ).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?token_hash=h&type=magiclink`)).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?code=x&type=magiclink`)).toBeNull();
    expect(
      parseSetPasswordLink(`${origin}/set-password?token_hash=h&type=email_change`),
    ).toBeNull();
    expect(parseSetPasswordLink(`${origin}/set-password?token_hash=h&type=signup`)).toBeNull();
  });

  it("flags credential-shaped URLs for scrubbing, valid or not", () => {
    expect(looksLikeSetPasswordCredential(`${origin}/set-password?code=x`)).toBe(true);
    expect(looksLikeSetPasswordCredential(`${origin}/set-password#access_token=a`)).toBe(true);
    expect(looksLikeSetPasswordCredential(`${origin}/set-password`)).toBe(false);
    expect(looksLikeSetPasswordCredential(`${origin}/login?code=x`)).toBe(false);
  });

  it("decodes token identity and requires confirmation only on identity change", () => {
    const payload = Buffer.from(
      JSON.stringify({ sub: "user-b", email: "b@school.example" }),
    ).toString("base64url");
    const token = `header.${payload}.signature`;
    expect(decodeAuthTokenIdentity(token)).toEqual({
      userId: "user-b",
      email: "b@school.example",
    });
    expect(decodeAuthTokenIdentity("not-a-jwt")).toBeNull();
    expect(decodeAuthTokenIdentity(null)).toBeNull();
    const incoming = decodeAuthTokenIdentity(token);
    expect(authLinkNeedsConfirmation(null, incoming)).toBe(true);
    expect(authLinkNeedsConfirmation("user-b", incoming)).toBe(false);
    expect(authLinkNeedsConfirmation("user-a", incoming)).toBe(true);
    // PKCE code / token hash: identity unknown before exchange.
    expect(authLinkNeedsConfirmation("user-a", null)).toBe(true);
    expect(authLinkNeedsConfirmation(null, null)).toBe(true);
  });
});

describe("set-password confirmation: existing session without e-mail (g31-01-b)", () => {
  const page = readFileSync("src/routes/set-password.tsx", "utf8");

  it("carries an explicit hasExistingUser flag derived from the session user", () => {
    expect(page).toContain("hasExistingUser: boolean");
    expect(page).toContain("hasExistingUser: existing !== null");
  });

  it("fresh wording and fresh cancel key on the flag, never on e-mail emptiness", () => {
    expect(page).toContain("pending.hasExistingUser");
    expect(page).toContain("auth.setPasswordConfirmSessionKnown");
    expect(page).toContain("auth.setPasswordConfirmSessionUnknown");
    expect(page).not.toContain(
      'pending.currentEmail\n                  ? "auth.setPasswordConfirmCancel"',
    );
    expect(page).toContain(
      'pending.hasExistingUser\n                  ? "auth.setPasswordConfirmCancel"',
    );
  });
});
