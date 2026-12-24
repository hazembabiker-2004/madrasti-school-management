import { describe, expect, it } from "vitest";

import {
  createSessionIdentityTracker,
  destinationFor,
  isAlreadyClaimed,
  mayAcceptInvitations,
  sessionIdentityChanged,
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

describe("createSessionIdentityTracker", () => {
  it("drops the cache when a remount first sees a different account", () => {
    // One tracker outlives gate mounts (module level in RequireAuth): the
    // gate unmounts on /login with A's rows cached, B signs in elsewhere,
    // and the remount must still compare B against A, not first sight.
    const tracker = createSessionIdentityTracker();
    expect(tracker.observe("user-a")).toBe(false);
    expect(tracker.observe("user-b")).toBe(true);
  });
  it("drops the cache on sign-out, then keeps it for the next first sight", () => {
    const tracker = createSessionIdentityTracker();
    expect(tracker.observe("user-a")).toBe(false);
    expect(tracker.observe(null)).toBe(true);
    expect(tracker.observe("user-b")).toBe(false);
  });
  it("keeps the cache on same-user token refresh and repeated sign-out", () => {
    const tracker = createSessionIdentityTracker();
    expect(tracker.observe(null)).toBe(false);
    expect(tracker.observe("user-a")).toBe(false);
    expect(tracker.observe("user-a")).toBe(false);
    expect(tracker.observe(null)).toBe(true);
    expect(tracker.observe(null)).toBe(false);
  });
});
