import { describe, expect, it } from "vitest";

import {
  createGenerationGuard,
  createSessionIdentityTracker,
  destinationFor,
  isAlreadyClaimed,
  mayAcceptInvitations,
  MIN_PASSWORD_LENGTH,
  sessionIdentityChanged,
  shouldClearCache,
  validateLogin,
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
