// Wave-320 web security: credential-URL scrubbing on /login + /setup,
// reauthentication detection, fail-safe sign-out, shared-device
// storage/TTL ceilings, and the set-password session rules. Everything
// is offline; Supabase calls are injected fakes or source assertions.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { credentialScrubbedUrl, isReauthenticationRequired } from "@/lib/auth-flow";
import {
  clearAuthStorage,
  clearStoredOrganization,
  createAuthStorage,
  isSharedDevice,
  setSharedDevice,
  signOutFailSafe,
} from "@/lib/device-security";
import {
  MAX_READ_TTL_MS,
  QUEUE_TTL_MS,
  createMemoryStore,
  isValidQueueEntry,
  readReadCache,
  writeReadCache,
} from "@/lib/offline-core";
import {
  READ_TTL_MS,
  SHARED_DEVICE_READ_TTL_MS,
  clearOfflineData,
  effectiveReadTtlMs,
  offlineRead,
  setOfflineOrg,
  setOfflineUser,
} from "@/lib/offline";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearOfflineData();
  vi.restoreAllMocks();
});

describe("credential scrubbing on /login and /setup", () => {
  it("removes tokens/codes from query and fragment, keeps benign params", () => {
    expect(
      credentialScrubbedUrl(
        "https://madrasti.example/login?code=pkce-1&type=recovery&next=%2Forg#access_token=a&refresh_token=r",
      ),
    ).toBe("/login?next=%2Forg");
    expect(credentialScrubbedUrl("https://madrasti.example/setup?token_hash=h&type=invite")).toBe(
      "/setup",
    );
    expect(
      credentialScrubbedUrl(
        "https://madrasti.example/login#error=access_denied&error_code=otp_expired",
      ),
    ).toBe("/login");
    expect(credentialScrubbedUrl("https://madrasti.example/login?otp=123456&lang=ar")).toBe(
      "/login?lang=ar",
    );
  });

  it("leaves clean URLs and the credential landing page alone", () => {
    expect(credentialScrubbedUrl("https://madrasti.example/login")).toBeNull();
    expect(credentialScrubbedUrl("https://madrasti.example/login?lang=en")).toBeNull();
    expect(credentialScrubbedUrl("https://madrasti.example/setup")).toBeNull();
    // /set-password owns its credential and scrubs it itself.
    expect(credentialScrubbedUrl("https://madrasti.example/set-password?code=x")).toBeNull();
    expect(credentialScrubbedUrl("not a url")).toBeNull();
    expect(credentialScrubbedUrl(undefined)).toBeNull();
  });

  it("both pages scrub on mount", () => {
    for (const page of ["src/routes/login.tsx", "src/routes/setup.tsx"]) {
      const source = readFileSync(page, "utf8");
      expect(source).toContain("scrubCredentialUrl()");
    }
  });
});

describe("reauthentication detection", () => {
  it("recognizes Supabase's secure-password-change refusal", () => {
    expect(isReauthenticationRequired({ code: "reauthentication_needed" })).toBe(true);
    expect(
      isReauthenticationRequired({ message: "Password update requires reauthentication" }),
    ).toBe(true);
    expect(isReauthenticationRequired({ message: "Reauthentication required" })).toBe(true);
  });

  it("does not misfire on other auth errors", () => {
    expect(isReauthenticationRequired({ code: "weak_password" })).toBe(false);
    expect(isReauthenticationRequired(new Error("network down"))).toBe(false);
    expect(isReauthenticationRequired(null)).toBe(false);
  });
});

describe("set-password session rules (source)", () => {
  const page = readFileSync("src/routes/set-password.tsx", "utf8");

  it("evicts other sessions after a password change, recovery included", () => {
    expect(page).toContain('supabase.auth.signOut({ scope: "others" })');
    expect(page).toContain("otherSessionsSignOutFailed");
  });

  it("in-session change proves current password and supports reauth nonce", () => {
    expect(page).toContain('source === "session" ? { current_password: currentPassword }');
    expect(page).toContain("supabase.auth.reauthenticate()");
    expect(page).toContain("nonce: reauthCode.trim()");
    expect(page).toContain("isReauthenticationRequired(error)");
  });
});

describe("fail-safe sign-out", () => {
  it("falls back to local sign-out and still navigates on network error", async () => {
    const order: string[] = [];
    await signOutFailSafe({
      clearLocalState: () => void order.push("clear"),
      signOutGlobal: async () => {
        order.push("global");
        return { error: new Error("Failed to fetch") };
      },
      signOutLocal: async () => {
        order.push("local");
        return { error: null };
      },
      navigateToLogin: () => void order.push("navigate"),
    });
    expect(order).toEqual(["clear", "global", "local", "navigate"]);
  });

  it("navigates even when global and local sign-out both throw", async () => {
    const navigate = vi.fn();
    await signOutFailSafe({
      clearLocalState: () => {
        throw new Error("storage blocked");
      },
      signOutGlobal: async () => {
        throw new Error("offline");
      },
      signOutLocal: async () => {
        throw new Error("storage blocked");
      },
      navigateToLogin: navigate,
    });
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("does not call the local fallback after a clean global sign-out", async () => {
    const local = vi.fn(async () => ({ error: null }));
    await signOutFailSafe({
      clearLocalState: () => undefined,
      signOutGlobal: async () => ({ error: null }),
      signOutLocal: local,
      navigateToLogin: () => undefined,
    });
    expect(local).not.toHaveBeenCalled();
  });
});

describe("shared-device mode and device state", () => {
  it("session rests in sessionStorage only while shared mode is on", () => {
    const storage = createAuthStorage();
    storage.setItem("sb-ref-auth-token", "personal");
    expect(localStorage.getItem("sb-ref-auth-token")).toBe("personal");
    expect(sessionStorage.getItem("sb-ref-auth-token")).toBeNull();

    setSharedDevice(true);
    expect(isSharedDevice()).toBe(true);
    storage.setItem("sb-ref-auth-token", "shared");
    expect(sessionStorage.getItem("sb-ref-auth-token")).toBe("shared");
    expect(storage.getItem("sb-ref-auth-token")).toBe("shared");

    setSharedDevice(false);
    expect(isSharedDevice()).toBe(false);
  });

  it("clearing device state removes madrasti.org and auth bytes everywhere", () => {
    localStorage.setItem("madrasti.org", "org-1");
    localStorage.setItem("sb-abc-auth-token", "x");
    localStorage.setItem("sb-abc-auth-token-code-verifier", "y");
    sessionStorage.setItem("sb-abc-auth-token", "z");
    localStorage.setItem("madrasti.lang", "ar");
    clearStoredOrganization();
    clearAuthStorage();
    expect(localStorage.getItem("madrasti.org")).toBeNull();
    expect(localStorage.getItem("sb-abc-auth-token")).toBeNull();
    expect(localStorage.getItem("sb-abc-auth-token-code-verifier")).toBeNull();
    expect(sessionStorage.getItem("sb-abc-auth-token")).toBeNull();
    // Preferences are not session state and survive sign-out.
    expect(localStorage.getItem("madrasti.lang")).toBe("ar");
  });

  it("sign-out wiring clears the org and sweeps auth storage", () => {
    const session = readFileSync("src/lib/session.ts", "utf8");
    expect(session).toContain("signOutFailSafe({");
    expect(session).toContain("clearStoredOrganization()");
    expect(session).toContain("clearAuthStorage()");
    expect(session).toContain('signOut({ scope: "local" })');
  });
});

describe("offline read TTL ceilings", () => {
  it("queued writes older than 30 days are invalid and quarantined", () => {
    const now = 1_800_000_000_000;
    const entry = {
      id: "q1",
      userId: "u1",
      orgId: "o1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [],
      createdAt: now - QUEUE_TTL_MS - 1,
      updatedAt: now - QUEUE_TTL_MS - 1,
      attempts: 0,
      nextAttemptAt: 0,
      status: "pending",
      lastError: null,
    };
    expect(isValidQueueEntry(entry, { userId: "u1", orgId: "o1" }, now)).toBe(false);
    expect(
      isValidQueueEntry(
        { ...entry, createdAt: now - 1000, updatedAt: now - 1000 },
        { userId: "u1", orgId: "o1" },
        now,
      ),
    ).toBe(true);
  });

  it("days-offline TTLs stay under the forged-copy ceiling", () => {
    // Reconciled policy: Hazem's multi-day offline requirement keeps
    // 7-day read copies; shared-device mode (below) caps to minutes.
    const day = 24 * 60 * 60 * 1000;
    expect(READ_TTL_MS.identity).toBeLessThanOrEqual(7 * day);
    expect(READ_TTL_MS.grades).toBeLessThanOrEqual(7 * day);
    expect(READ_TTL_MS.notifications).toBeLessThanOrEqual(2 * day);
    for (const ttl of Object.values(READ_TTL_MS)) {
      expect(ttl).toBeLessThanOrEqual(MAX_READ_TTL_MS);
    }
    expect(MAX_READ_TTL_MS).toBe(8 * day);
  });

  it("shared-device mode caps every read TTL to minutes", () => {
    expect(effectiveReadTtlMs(READ_TTL_MS.grades)).toBe(READ_TTL_MS.grades);
    setSharedDevice(true);
    expect(effectiveReadTtlMs(READ_TTL_MS.grades)).toBe(SHARED_DEVICE_READ_TTL_MS);
    expect(effectiveReadTtlMs(60_000)).toBe(60_000);
  });

  it("a copy older than the current ceiling is refused and deleted", () => {
    const store = createMemoryStore();
    const identity = { userId: "user-a", orgId: "org-1" };
    const now = 1_700_000_000_000;
    writeReadCache(store, identity, "grades:scores:x", [1], READ_TTL_MS.grades, now);
    // Inside its stored expiry but past the shared-device ceiling.
    expect(
      readReadCache(
        store,
        identity,
        "grades:scores:x",
        now + SHARED_DEVICE_READ_TTL_MS + 1,
        SHARED_DEVICE_READ_TTL_MS,
      ),
    ).toBeNull();
    expect(store.keys()).toHaveLength(0);
  });

  it("offlineRead serves no stale copy past the shared ceiling", async () => {
    setOfflineUser("user-a");
    setOfflineOrg("org-1");
    const fresh = await offlineRead("org-1", "grades:scores:x", READ_TTL_MS.grades, async () => [
      "score",
    ]);
    expect(fresh).toEqual(["score"]);
    // Same device, shared mode switched on afterwards, network gone:
    // the copy is minutes old at most in this test, so age it by
    // moving the clock past the ceiling instead of waiting.
    setSharedDevice(true);
    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow + SHARED_DEVICE_READ_TTL_MS + 1_000);
    await expect(
      offlineRead("org-1", "grades:scores:x", READ_TTL_MS.grades, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toThrow("Failed to fetch");
  });
});
