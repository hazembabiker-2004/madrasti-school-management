import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Session } from "@supabase/supabase-js";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";

import { fetchContext, fetchPermissions, type Ctx, type Membership } from "./api";
import { applyDocumentLocale } from "./document-locale";
import { DirectionProvider } from "./direction";
import { createEncryptedStore } from "./encrypted-store";
import {
  can as canPerm,
  canAll as canAllPerm,
  canAllWithoutDeny as canAllWithoutDenyPerm,
  canIn as canInPerm,
  pickActiveOrg,
  type Locale,
  type PermRow,
} from "./logic";
import { NO_ORG, withTimeout } from "./offline-core";
import {
  clearOfflineCacheForUser,
  flushOfflineQueue,
  initOfflineStore,
  noteNetworkFailure,
  noteNetworkSuccess,
  setOfflineScope,
  wipeAllOfflineData,
} from "./offline-store";
import type { KeyValueStore } from "./secure-storage";
import { createSqliteStore } from "./sqlite-store";
import { isConfigured, supabase } from "./supabase";

const LOCALE_KEY = "madrasti.locale";
// The chosen organization is no longer persisted (the old
// "madrasti.org" preference is deleted below and never read): a
// stored org id outliving sign-out leaks which school the previous
// user belonged to on a shared device, for a one-tap convenience.
const LEGACY_ORG_KEY = "madrasti.org";

// Durable offline storage: cached reads and the write queue live in
// SQLite on native (AsyncStorage legacy/web), encrypted at rest under
// per-user keyrings (XChaCha20-Poly1305, see encrypted-store.ts; the
// session itself stays in secure storage as before). Keyrings,
// migration markers and freshness marks are kept apart from the
// ciphertexts: in SecureStore (Keychain/Keystore) on native, with
// WHEN_UNLOCKED_THIS_DEVICE_ONLY on iOS so they never migrate to
// another device through a backup restore (which would also resurrect
// rolled-back ciphertexts as fresh). Web has no SecureStore, so there
// they sit in localStorage — AsyncStorage's web backend; that hides
// data from casual storage inspection but is NOT protection against
// XSS or storage editing, and encrypted-store.ts documents the
// difference honestly. Legacy plaintext migrates exactly once behind
// a SecureStore marker; after that, plaintext, tampered, transplanted,
// or rolled-back values surface through the offline layer's
// visible-corruption quarantine, never silently. Injected here, before
// any screen can call the API, so offline-store stays loadable without
// native modules.
const SECURE_STORE_OPTIONS = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
} as const;
const encryptionKeyStore: KeyValueStore =
  Platform.OS === "web"
    ? {
        getItem: (key) => AsyncStorage.getItem(key),
        setItem: (key, value) => AsyncStorage.setItem(key, value),
        removeItem: (key) => AsyncStorage.removeItem(key),
      }
    : {
        getItem: (key) => SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS),
        setItem: (key, value) => SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS),
        removeItem: (key) => SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS),
      };

const legacyStore: KeyValueStore = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
  // Real key enumeration: sign-out clearing and device size caps must
  // see the actual keys even if a bookkeeping index is corrupt.
  // Encryption changes values only; keys pass through unchanged.
  getAllKeys: () => AsyncStorage.getAllKeys(),
};

// Native: SQLite (expo-sqlite) is the durable offline database —
// transactional, crash-safe, built for days without internet — with
// the encrypted values inside it and one-time verified migration from
// AsyncStorage. Web keeps the legacy backend here; the website/PWA
// uses IndexedDB (src/lib/idb-store.ts) as its equivalent.
const durableStore: KeyValueStore =
  Platform.OS === "web"
    ? legacyStore
    : createSqliteStore(() => SQLite.openDatabaseAsync("madrasti-offline.db"), legacyStore);

initOfflineStore(
  // durableStore is SQLite on native (real getAllKeys enumeration, so
  // sign-out clearing and device size caps see actual keys even if a
  // bookkeeping index is corrupt) and the legacy backend on web.
  // Encryption changes values only; keys pass through unchanged.
  createEncryptedStore(durableStore, {
    keyStore: encryptionKeyStore,
    randomBytes: (byteCount) => Crypto.getRandomBytesAsync(byteCount),
  }),
);

// Queue replay triggers beyond the store's periodic timer: returning to
// the foreground is the classic "connection is back" moment on a phone
// that was in a pocket or another app, and the web online/offline
// events say it directly. No NetInfo dependency needed.
AppState.addEventListener("change", (next) => {
  if (next === "active") void flushOfflineQueue();
});
if (Platform.OS === "web") {
  const target = globalThis as {
    addEventListener?: (type: string, fn: () => void) => void;
  };
  target.addEventListener?.("online", () => {
    noteNetworkSuccess();
    void flushOfflineQueue();
  });
  target.addEventListener?.("offline", () => noteNetworkFailure());
}

async function readPref(key: string): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    return await SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS);
  } catch {
    return null;
  }
}

async function writePref(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    await SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS);
  } catch {
    // Preferences are best-effort; the session itself is stored separately.
  }
}

type SessionState = {
  ready: boolean;
  configured: boolean;
  session: Session | null;
  ctx: Ctx | null;
  org: Membership | null;
  perms: PermRow[];
  locale: Locale;
  error: boolean;
  /** Permission held somewhere (any branch); gate before fetching. */
  can: (key: string) => boolean;
  /** Permission held organization-wide. */
  canAll: (key: string) => boolean;
  /** Org-wide with no branch deny: unfiltered org-wide lists only. */
  canAllWithoutDeny: (key: string) => boolean;
  /** Permission held for one branch (explicit deny wins). */
  canIn: (key: string, branchId: string) => boolean;
  setOrg: (org: Membership) => void;
  toggleLocale: () => void;
  reload: () => Promise<void>;
  signOut: (options?: { wipeAll?: boolean }) => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [org, setOrgState] = useState<Membership | null>(null);
  const [perms, setPerms] = useState<PermRow[]>([]);
  const [locale, setLocale] = useState<Locale>("ar");
  const [error, setError] = useState(false);

  // Generation guard: context loads, org switches, and auth changes race
  // each other (a slow fetchPermissions for org A must never land after
  // the user switched to org B). Every commit checks it is still the
  // latest generation, and ctx/org/perms are committed together in one
  // render — never a new org paired with the previous org's permissions.
  const generation = useRef(0);
  const sessionUserId = useRef<string | null>(null);
  const lastContextLoad = useRef(0);

  const loadContext = useCallback(async () => {
    const gen = ++generation.current;
    setError(false);
    try {
      const next = await fetchContext();
      // Only an active organization of an active account is ever the
      // working org. A suspended/removed membership stays listed for
      // explanation but never receives the offline scope, permissions,
      // or queue flushes. The org choice is not persisted (shared
      // device, see LEGACY_ORG_KEY), so no saved id is consulted.
      const accountActive = !next.account || next.account.status === "active";
      const chosen = accountActive ? pickActiveOrg(next.memberships, null) : null;
      const nextPerms = chosen ? await fetchPermissions(chosen.organization_id) : [];
      if (generation.current !== gen) return;
      // Point the offline layer at this user+org: its queue flushes and
      // its cached reads serve; other scopes stay sealed under their keys.
      setOfflineScope({ userId: next.user_id, orgId: chosen?.organization_id ?? NO_ORG });
      lastContextLoad.current = Date.now();
      setCtx(next);
      setOrgState(chosen);
      setPerms(nextPerms);
    } catch {
      if (generation.current === gen) setError(true);
    }
  }, []);

  useEffect(() => {
    applyDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    void (async () => {
      await SecureStore.deleteItemAsync(LEGACY_ORG_KEY).catch(() => undefined);
      const savedLocale = await readPref(LOCALE_KEY);
      if (savedLocale === "en" || savedLocale === "ar") setLocale(savedLocale);
      const { data } = await supabase.auth.getSession();
      sessionUserId.current = data.session?.user.id ?? null;
      // Scope before context loads, so a restored session can read its
      // cached context/permissions and enter the app fully offline.
      if (data.session) setOfflineScope({ userId: data.session.user.id, orgId: NO_ORG });
      setSession(data.session);
      if (data.session && isConfigured) {
        // A restored session never claims invitations automatically
        // (wave324 vuln 7/8): consent is explicit per organization.
        await loadContext();
      }
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      // A different user (or sign-out) invalidates the previous context in
      // the same commit as the session change; a token refresh for the
      // same user keeps it, so the UI does not flicker every hour.
      if (sessionUserId.current !== (next?.user.id ?? null)) {
        const previousUserId = sessionUserId.current;
        sessionUserId.current = next?.user.id ?? null;
        generation.current += 1;
        setCtx(null);
        setOrgState(null);
        setPerms([]);
        // A different user (or sign-out) seals the previous scope: its
        // cached reads are wiped, and its queued writes stay persisted
        // under that user's keys — never sent under the new user, and
        // resumed only if that same user signs back in.
        if (previousUserId) void clearOfflineCacheForUser(previousUserId);
        setOfflineScope(next ? { userId: next.user.id, orgId: NO_ORG } : null);
      }
      setSession(next);
      if (next && isConfigured) {
        // Sign-in never claims invitations automatically (wave324
        // vuln 7); context loads directly for every event.
        void loadContext();
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [loadContext]);

  // Permissions/memberships revalidate while the app lives: on return
  // to the foreground (throttled) and every 15 minutes, so a revoked
  // permission or removed membership stops rendering promptly online
  // instead of living out the cache TTL. Offline, the fetch fails into
  // the bounded cache and the current context stays.
  useEffect(() => {
    if (!session) return;
    const maybeReload = () => {
      if (Date.now() - lastContextLoad.current > 5 * 60 * 1000) void loadContext();
    };
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") maybeReload();
    });
    const timer = setInterval(() => void loadContext(), 15 * 60 * 1000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [session, loadContext]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      configured: isConfigured,
      session,
      ctx,
      org,
      perms,
      locale,
      error,
      can: (key) => canPerm(perms, key),
      canAll: (key) => canAllPerm(perms, key),
      canAllWithoutDeny: (key) => canAllWithoutDenyPerm(perms, key),
      canIn: (key, branchId) => canInPerm(perms, key, branchId),
      setOrg: (next) => {
        // Inactive organizations are never selectable as the working
        // org, whatever a stale screen or deep link asks for.
        if (next.status !== "active") return;
        const gen = ++generation.current;
        // Fail closed while permissions load: the new org is committed
        // with no permissions, never with the previous org's.
        setOrgState(next);
        setPerms([]);
        if (sessionUserId.current) {
          setOfflineScope({ userId: sessionUserId.current, orgId: next.organization_id });
        }
        void fetchPermissions(next.organization_id)
          .then((nextPerms) => {
            if (generation.current === gen) setPerms(nextPerms);
          })
          .catch(() => {
            if (generation.current === gen) setPerms([]);
          });
      },
      toggleLocale: () => {
        const next: Locale = locale === "ar" ? "en" : "ar";
        setLocale(next);
        void writePref(LOCALE_KEY, next);
      },
      reload: loadContext,
      signOut: async (options) => {
        const userId = sessionUserId.current;
        if (options?.wipeAll) {
          // Explicit wipe-all: every user's offline cache, queue and
          // quarantine on this device, the locale preference and
          // non-sensitive seen-flags. Ciphertext is deleted above;
          // the device encryption key stays in SecureStore (it also
          // protects other users' sealed queues on this device).
          await wipeAllOfflineData().catch(() => undefined);
          await SecureStore.deleteItemAsync(LOCALE_KEY).catch(() => undefined);
          await AsyncStorage.multiRemove([
            LEGACY_ORG_KEY,
            "madrasti.entrance.seen",
            "lov.notifications.primer",
          ]).catch(() => undefined);
        } else if (userId) {
          // Cached reads are wiped on sign-out; queued writes remain
          // sealed (encrypted) under this user's scope and resume
          // only if the same user signs back in.
          await clearOfflineCacheForUser(userId).catch(() => undefined);
        }
        setOfflineScope(null);
        // Bounded so signing out on a dead connection cannot hang the
        // UI; supabase-js clears the local session either way.
        await withTimeout(supabase.auth.signOut(), 8_000).catch(() => undefined);
      },
    }),
    [ready, session, ctx, org, perms, locale, error, loadContext],
  );

  return (
    <SessionContext.Provider value={value}>
      <DirectionProvider locale={locale}>{children}</DirectionProvider>
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
