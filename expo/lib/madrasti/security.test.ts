// Wave320 security closures reconciled over PR #104-#106: queue and
// quarantine TTL, wipe-all, password change reauth + revoke-others,
// api-client host allowlist, and the app/eas config posture. The
// encrypted offline store itself is main's XChaCha20-Poly1305 layer
// (encrypted-store.test.ts), kept over wave320's alternative.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { validateApiBaseUrl, validateApiPath } from "../api-url";
import { createOfflineCache, type OfflineScope } from "./offline-core";
import { createOfflineQueue, QUEUE_TTL_MS, QUARANTINE_TTL_MS } from "./offline-queue";
import * as offlineStore from "./offline-store";
import { changePassword, type PasswordAuth } from "./password-change";
import type { KeyValueStore } from "./secure-storage";

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
    getAllKeys: async () => [...data.keys()],
  };
}

const scopeA: OfflineScope = { userId: "user-a", orgId: "org-1" };
const scopeB: OfflineScope = { userId: "user-b", orgId: "org-1" };
const DAY = 24 * 60 * 60 * 1000;

describe("queue and quarantine TTL", () => {
  test("operations older than the TTL are quarantined, never replayed", async () => {
    const raw = memoryStore();
    let now = 1_700_000_000_000;
    const queue = createOfflineQueue(raw, scopeA, undefined, () => now);
    await queue.enqueue({ kind: "markAllRead" });
    now += QUEUE_TTL_MS + DAY;
    const executed: string[] = [];
    const summary = await queue.flush(async (op) => {
      executed.push(op.id);
    });
    expect(executed).toEqual([]);
    expect(summary.sent).toBe(0);
    expect(await queue.counts()).toEqual({ pending: 0, failed: 0, conflict: 0, corrupt: 1 });
  });

  test("quarantine entries expire after their TTL", async () => {
    const raw = memoryStore();
    let now = 1_700_000_000_000;
    const queue = createOfflineQueue(raw, scopeA, undefined, () => now);
    raw.data.set("madrasti.offline.v1.queue.user-a.org-1", "{broken");
    expect((await queue.counts()).corrupt).toBe(1);
    now += QUARANTINE_TTL_MS + DAY;
    expect((await queue.counts()).corrupt).toBe(0);
    expect(raw.data.has("madrasti.offline.v1.queue.user-a.org-1.corrupt")).toBe(false);
  });

  test("cache quarantine expires after its TTL", async () => {
    const raw = memoryStore();
    let now = 1_700_000_000_000;
    const cache = createOfflineCache(raw, undefined, () => now);
    await cache.put(scopeA, "students", ["x"], 60_000);
    const key = [...raw.data.keys()].find((k) => k.endsWith(".students")) as string;
    raw.data.set(key, "{not json");
    expect(await cache.get(scopeA, "students")).toBeNull();
    expect(raw.data.has(`${key}.corrupt`)).toBe(true);
    now += 31 * DAY;
    expect(await cache.get(scopeA, "students")).toBeNull();
    expect(raw.data.has(`${key}.corrupt`)).toBe(false);
  });
});

describe("wipe-all offline data", () => {
  test("removes every user's cache, queue and quarantine keys", async () => {
    const raw = memoryStore();
    offlineStore.initOfflineStore(raw);
    await createOfflineCache(raw).put(scopeA, "students", ["a"], 60_000);
    await createOfflineCache(raw).put(scopeB, "students", ["b"], 60_000);
    await createOfflineQueue(raw, scopeA).enqueue({ kind: "markAllRead" });
    raw.data.set("madrasti.locale", "ar");
    expect(await offlineStore.wipeAllOfflineData()).toBe(true);
    expect([...raw.data.keys()].filter((k) => k.startsWith("madrasti.offline.v1."))).toEqual([]);
    expect(raw.data.get("madrasti.locale")).toBe("ar");
  });
});

describe("password change", () => {
  function fakeAuth(overrides: Partial<PasswordAuth> = {}) {
    const calls: string[] = [];
    const auth: PasswordAuth = {
      getSession: async () => ({
        data: { session: { user: { id: "user-1" } } },
        error: null,
      }),
      signInWithPassword: async () => {
        calls.push("reauth");
        return { data: { user: { id: "user-1" } }, error: null };
      },
      updateUser: async () => {
        calls.push("update");
        return { data: { user: { id: "user-1" } }, error: null };
      },
      signOut: async ({ scope }) => {
        calls.push(`signOut:${scope}`);
        return { error: null };
      },
      ...overrides,
    };
    return { auth, calls };
  }

  test("current mode reauthenticates, updates, then revokes other sessions", async () => {
    const { auth, calls } = fakeAuth();
    const result = await changePassword({
      auth,
      mode: "current",
      userId: "user-1",
      email: "head@school.edu",
      currentPassword: "old-password",
      newPassword: "new-password-1",
    });
    expect(result).toEqual({ ok: true, userId: "user-1" });
    expect(calls).toEqual(["reauth", "update", "signOut:others"]);
  });

  test("wrong current password changes nothing", async () => {
    const { auth, calls } = fakeAuth({
      signInWithPassword: async () => ({ data: { user: null }, error: new Error("bad") }),
    });
    const result = await changePassword({
      auth,
      mode: "current",
      userId: "user-1",
      email: "head@school.edu",
      currentPassword: "wrong",
      newPassword: "new-password-1",
    });
    expect(result).toEqual({ ok: false, stage: "reauth" });
    expect(calls).toEqual([]);
  });

  test("link mode needs no current password but still revokes others", async () => {
    const { auth, calls } = fakeAuth();
    const result = await changePassword({
      auth,
      mode: "link",
      userId: "user-1",
      email: null,
      newPassword: "new-password-1",
    });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(["update", "signOut:others"]);
  });

  test("revocation failure is reported distinctly, not as success", async () => {
    const { auth } = fakeAuth({
      signOut: async () => ({ error: new Error("offline") }),
    });
    const result = await changePassword({
      auth,
      mode: "link",
      userId: "user-1",
      email: null,
      newPassword: "new-password-1",
    });
    expect(result).toEqual({ ok: false, stage: "revoke-others", userId: "user-1" });
  });
});

describe("api-client backend allowlist", () => {
  test("only https on the production host is accepted", () => {
    expect(validateApiBaseUrl("https://madrasti-azure.vercel.app")).toBe(
      "https://madrasti-azure.vercel.app",
    );
    expect(validateApiBaseUrl("https://madrasti-azure.vercel.app/")).toBe(
      "https://madrasti-azure.vercel.app",
    );
    for (const bad of [
      undefined,
      "",
      "http://madrasti-azure.vercel.app",
      "https://evil.example",
      "https://madrasti-azure.vercel.app.evil.example",
      "https://user:pass@madrasti-azure.vercel.app",
      "https://madrasti-azure.vercel.app:8443",
      "https://madrasti-azure.vercel.app/api",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(validateApiBaseUrl(bad)).toBeNull();
    }
  });

  test("request paths cannot escape the validated host", () => {
    expect(validateApiPath("/api/public/version")).toBe("/api/public/version");
    for (const bad of [
      "api/x",
      "//evil.example/x",
      "https://evil.example/x",
      "/\\evil",
      "@evil/x",
    ]) {
      expect(validateApiPath(bad)).toBeNull();
    }
  });
});

describe("app and eas config posture", () => {
  const root = join(import.meta.dir, "..", "..");
  const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
  const eas = JSON.parse(readFileSync(join(root, "eas.json"), "utf8"));

  test("app links prepared, permissions pinned, backup off", () => {
    expect(app.ios.associatedDomains).toEqual(["applinks:madrasti-azure.vercel.app"]);
    expect(app.ios.infoPlist.NSAppTransportSecurity.NSAllowsArbitraryLoads).toBe(false);
    expect(app.android.allowBackup).toBe(false);
    expect(app.android.permissions).toEqual(["android.permission.INTERNET"]);
    expect(app.android.blockedPermissions).toContain("android.permission.POST_NOTIFICATIONS");
    expect(app.android.blockedPermissions).toContain("android.permission.CAMERA");
    expect(app.android.blockedPermissions).toContain("android.permission.ACCESS_FINE_LOCATION");
    expect(app.android.intentFilters).toEqual([
      {
        action: "VIEW",
        autoVerify: true,
        data: [
          { scheme: "https", host: "madrasti-azure.vercel.app", pathPrefix: "/set-password" },
          { scheme: "https", host: "madrasti-azure.vercel.app", pathPrefix: "/family" },
          { scheme: "https", host: "madrasti-azure.vercel.app", pathPrefix: "/invitations" },
          { scheme: "https", host: "madrasti-azure.vercel.app", pathPrefix: "/join" },
          { scheme: "https", host: "madrasti-azure.vercel.app", path: "/me" },
        ],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ]);
    expect(app.plugins).toContain("./plugins/with-android-security");
  });

  test("android security plugin pins cleartext and backup off", async () => {
    const plugin = (await import("../../plugins/with-android-security.js")).default;
    const manifest = { manifest: { application: [{ $: {} }] } };
    const result = plugin.applyAndroidSecurity(manifest);
    expect(result.manifest.application[0].$["android:usesCleartextTraffic"]).toBe("false");
    expect(result.manifest.application[0].$["android:allowBackup"]).toBe("false");
  });

  test("lite and modern inherit production with autoIncrement", () => {
    for (const name of ["lite", "modern"]) {
      expect(eas.build[name].extends).toBe("production");
      expect(eas.build[name].autoIncrement).toBe(true);
      expect(eas.build[name].android.buildType).toBe("apk");
    }
    expect(eas.build.production.autoIncrement).toBe(true);
    expect(eas.build.production.environment).toBe("production");
  });

  test("no fragment-token session path remains in app code", () => {
    const screen = readFileSync(join(root, "app/set-password.tsx"), "utf8");
    expect(screen).not.toContain("setSession");
    expect(screen).not.toContain("access_token");
    const session = readFileSync(join(root, "lib/madrasti/session.tsx"), "utf8");
    expect(session).not.toContain("readPref(LEGACY_ORG_KEY)");
    expect(session).toContain("deleteItemAsync(LEGACY_ORG_KEY)");
  });
});
