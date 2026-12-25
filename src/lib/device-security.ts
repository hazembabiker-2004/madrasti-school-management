/**
 * Device-level session hygiene for shared computers (school offices):
 *
 * - Shared-device mode is an explicit opt-in on the sign-in form. While
 *   it is on, the Supabase session rests in sessionStorage (gone when
 *   the tab/browser closes) instead of localStorage, and the offline
 *   read cache is capped to minutes (see src/lib/offline.ts). The flag
 *   itself is not sensitive and stays in localStorage so the choice
 *   survives to the next sign-in on the same machine.
 * - Signing out always removes the remembered organization
 *   (`madrasti.org`) and any Supabase auth bytes from BOTH storages,
 *   even when the network sign-out fails: the next person on this
 *   device must not inherit the previous person's org selection or a
 *   resurrectable session.
 */

export const SHARED_DEVICE_KEY = "madrasti.sharedDevice";
export const CURRENT_ORG_KEY = "madrasti.org";
/** Fired after the remembered organization is cleared in this tab. */
export const CURRENT_ORG_CLEARED_EVENT = "madrasti:current-org-cleared";

function safeStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const storage = window[kind];
    storage.getItem("__madrasti_storage_probe__");
    return storage;
  } catch {
    return null;
  }
}

export function isSharedDevice(): boolean {
  try {
    return safeStorage("localStorage")?.getItem(SHARED_DEVICE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSharedDevice(shared: boolean): void {
  try {
    const storage = safeStorage("localStorage");
    if (!storage) return;
    if (shared) storage.setItem(SHARED_DEVICE_KEY, "1");
    else storage.removeItem(SHARED_DEVICE_KEY);
  } catch {
    // Blocked storage: the choice applies nowhere, sign-in still works.
  }
}

/**
 * Auth storage adapter whose backing store follows the shared-device
 * flag at call time, so toggling the checkbox on the sign-in form
 * takes effect for the session about to be created even if the
 * Supabase client was already constructed earlier in this page load.
 */
export function createAuthStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const backing = () =>
    safeStorage(isSharedDevice() ? "sessionStorage" : "localStorage") ?? undefined;
  return {
    getItem: (key) => {
      try {
        return backing()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        backing()?.setItem(key, value);
      } catch {
        // Quota/blocked storage: Supabase keeps the session in memory.
      }
    },
    removeItem: (key) => {
      try {
        backing()?.removeItem(key);
      } catch {
        // Best effort; clearAuthStorage below sweeps both stores.
      }
    },
  };
}

/** Remove the remembered organization and tell the in-memory store. */
export function clearStoredOrganization(): void {
  try {
    safeStorage("localStorage")?.removeItem(CURRENT_ORG_KEY);
  } catch {
    // Best effort: the event below still resets the in-memory choice.
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(CURRENT_ORG_CLEARED_EVENT));
    }
  } catch {
    // No window (SSR/tests): nothing in memory to reset.
  }
}

/**
 * Sweep Supabase auth entries (`sb-<ref>-auth-token` and its PKCE
 * verifier siblings) from both storages. Sign-out's local fallback
 * already removes the active store's copy; this catches the other
 * store after a shared-device toggle and any orphaned verifier.
 */
export function clearAuthStorage(): void {
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    const storage = safeStorage(kind);
    if (!storage) continue;
    try {
      const doomed: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && /^sb-[a-z0-9]+-auth-token/.test(key)) doomed.push(key);
      }
      for (const key of doomed) storage.removeItem(key);
    } catch {
      // Blocked storage cannot hold a session to leak.
    }
  }
}

export type SignOutResult = { error: unknown } | null | undefined;

export type FailSafeSignOutDeps = {
  /** Global sign-out (revokes every session server-side when online). */
  signOutGlobal: () => Promise<SignOutResult>;
  /** Local-only sign-out: drops this device's session without network. */
  signOutLocal: () => Promise<SignOutResult>;
  /** Purge device state: query cache, offline data, org, auth bytes. */
  clearLocalState: () => void | Promise<void>;
  /** Leave for the sign-in page. */
  navigateToLogin: () => void | Promise<void>;
};

/**
 * Sign-out that cannot strand a session on a shared device: local
 * state is purged first, a failed/thrown global sign-out (offline,
 * gateway error) falls back to a local sign-out, and navigation to
 * /login happens in a finally even if every network call failed.
 * Supabase documents exactly this fallback: global sign-out while
 * offline returns an error and keeps the user signed in.
 */
export async function signOutFailSafe(deps: FailSafeSignOutDeps): Promise<void> {
  try {
    await deps.clearLocalState();
  } catch {
    // Purging is best-effort per store; never block the sign-out itself.
  }
  try {
    const result = await deps.signOutGlobal();
    if (result?.error) throw result.error;
  } catch {
    try {
      await deps.signOutLocal();
    } catch {
      // Even the local fallback failed (blocked storage): the storage
      // sweep in clearLocalState already ran, and navigation below
      // still ends the visible session.
    }
  } finally {
    await deps.navigateToLogin();
  }
}
