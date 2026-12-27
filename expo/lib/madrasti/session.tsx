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

import {
  cachedOrganizationName,
  fetchContext,
  fetchPermissions,
  type Ctx,
  type Membership,
} from "./api";
import { applyDocumentLocale } from "./document-locale";
import { DirectionProvider } from "./direction";
import {
  createEncryptedStore,
  deleteKeyMaterial,
  highWaterNameFor,
  isOfflineDataKey,
  keyringNameFor,
  migrationMarkerNameFor,
  OFFLINE_ENCRYPTION_KEY_NAME,
  scopeUserSegment,
} from "./encrypted-store";
import {
  can as canPerm,
  canAll as canAllPerm,
  canAllWithoutDeny as canAllWithoutDenyPerm,
  canIn as canInPerm,
  resolveContextCommit,
  shouldApplyRestoredSession,
  signOutRevokingThenClearingLocal,
  type Locale,
  type PermRow,
} from "./logic";
import { encodeSegment, NO_ORG, withTimeout } from "./offline-core";
import {
  clearOfflineCacheForUser,
  flushOfflineQueue,
  initOfflineStore,
  noteNetworkFailure,
  noteStorageDegraded,
  noteStorageRecovered,
  noteNetworkSuccess,
  setOfflineScope,
  wipeAllOfflineData,
} from "./offline-store";
import { COMFORT_STORAGE_KEY, HELP_STORAGE_KEY } from "./comfort";
import { ONBOARDING_SEEN_KEY } from "./opening";
import type { KeyValueStore } from "./secure-storage";
import { createSqliteStore } from "./sqlite-store";
import { abortInFlightRequests, isConfigured, supabase } from "./supabase";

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
        // Web key material shares AsyncStorage; enumeration lets the
        // high-water sweep bound mark growth (pentest5). Native
        // SecureStore cannot enumerate (documented limit).
        getAllKeys: () => AsyncStorage.getAllKeys(),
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
    : createSqliteStore(
        () => SQLite.openDatabaseAsync("madrasti-offline.db"),
        legacyStore,
        Date.now,
        // SQLite fallback is surfaced in the banner, never silent
        // (wave335 Expo-9); recovery clears the flag (pentest5).
        () => noteStorageDegraded(),
        () => noteStorageRecovered(),
      );

// durableStore is SQLite on native (real getAllKeys enumeration, so
// sign-out clearing and device size caps see actual keys even if a
// bookkeeping index is corrupt) and the legacy backend on web.
// Encryption changes values only; keys pass through unchanged. The
// store handle is kept so wipe-all can reset its memoized key
// material after crypto-shredding (pentest3-7).
const encryptedStore = createEncryptedStore(durableStore, {
  keyStore: encryptionKeyStore,
  randomBytes: (byteCount) => Crypto.getRandomBytesAsync(byteCount),
});
initOfflineStore(encryptedStore);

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

export type SignOutReport = {
  /** Wipe-all completeness; null when wipe-all was not requested. */
  wiped: boolean | null;
  /**
   * Key-material deletion completeness (pentest5); null when wipe-all
   * was not requested or the wipe itself failed (keys deliberately
   * kept). False means keyrings/markers/marks may survive — the
   * device must not be reported clean.
   */
  keysCleared: boolean | null;
  /** Cached reads of the signing-out user were cleared. */
  cacheCleared: boolean;
  serverRevoked: boolean;
  localCleared: boolean;
  /** True when every requested local erasure actually completed. */
  complete: boolean;
};

type SessionState = {
  ready: boolean;
  /**
   * `${userId}:${orgId}` — screen-local state is bound to this, not to
   * the organization alone (wave335 Expo-1): a session switch inside
   * the same organization must reset every screen's local state.
   */
  identityKey: string;
  configured: boolean;
  session: Session | null;
  ctx: Ctx | null;
  org: Membership | null;
  /**
   * Active organization's name from the local context cache, for the
   * opening mosaic right after sign-in (before ctx lands). Null
   * before sign-in and cleared the moment the user changes, so a
   * previous school never shows on a shared device.
   */
  cachedOrgName: string | null;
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
  signOut: (options?: { wipeAll?: boolean }) => Promise<SignOutReport>;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [org, setOrgState] = useState<Membership | null>(null);
  const [cachedOrgName, setCachedOrgName] = useState<string | null>(null);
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
  // The user's chosen organization, in memory only (pentest5):
  // context revalidation keeps it while still active instead of
  // resetting to the first active membership. Never persisted —
  // a stored org id outliving sign-out leaks on a shared device.
  const chosenOrgId = useRef<string | null>(null);
  // Initial-restore race guard (pentest5): what the auth listener
  // delivered while the startup getSession() was still in flight.
  const listenerDelivery = useRef<{ fired: boolean; userId: string | null }>({
    fired: false,
    userId: null,
  });

  // One context load at a time per user: startup restore and the
  // auth listener's INITIAL_SESSION race each other, and without
  // this both paid my_context (+permissions) at every cold start.
  // A different user never joins the previous user's load.
  const contextInFlight = useRef<{ userId: string | null; run: Promise<void> } | null>(null);
  const loadContext = useCallback((): Promise<void> => {
    const userId = sessionUserId.current;
    const existing = contextInFlight.current;
    if (existing && existing.userId === userId) return existing.run;
    const run = loadContextOnce();
    contextInFlight.current = { userId, run };
    void run.finally(() => {
      if (contextInFlight.current?.run === run) contextInFlight.current = null;
    });
    return run;
    async function loadContextOnce(): Promise<void> {
      const gen = ++generation.current;
      setError(false);
      let next: Ctx;
      try {
        next = await fetchContext();
      } catch {
        // Total failure: offline cache already had its chance inside
        // fetchContext. Keep the current same-user context (bounded by
        // the identity TTL) and flag the error; a user change clears
        // ctx/org/perms in the auth listener before this can run.
        if (generation.current === gen) setError(true);
        return;
      }
      if (generation.current !== gen) return;
      // Only an active organization of an active account is ever the
      // working org. A suspended/removed membership stays listed for
      // explanation but never receives the offline scope, permissions,
      // or queue flushes. The org choice is not persisted (shared
      // device, see LEGACY_ORG_KEY), so no saved id is consulted.
      const accountActive = !next.account || next.account.status === "active";
      const chosen = resolveContextCommit(
        next.memberships,
        accountActive,
        [],
        chosenOrgId.current,
      ).org;
      let nextPerms: PermRow[] | null = [];
      if (chosen) {
        try {
          nextPerms = await fetchPermissions(chosen.organization_id);
        } catch {
          // Partial failure (wave335 Expo-5): fresh context, failed
          // permissions. Commit fail-closed below with NO permissions —
          // never keep the previous org's/user's stale grants.
          nextPerms = null;
        }
      }
      if (generation.current !== gen) return;
      const commit = resolveContextCommit(
        next.memberships,
        accountActive,
        nextPerms,
        chosenOrgId.current,
      );
      // Remember the committed org (the kept choice, or the fallback
      // when the choice went inactive) for the next revalidation.
      chosenOrgId.current = commit.org?.organization_id ?? null;
      // Point the offline layer at this user+org: its queue flushes and
      // its cached reads serve; other scopes stay sealed under their keys.
      setOfflineScope({ userId: next.user_id, orgId: commit.org?.organization_id ?? NO_ORG });
      lastContextLoad.current = Date.now();
      setCtx(next);
      setOrgState(commit.org);
      // Stable identity when grants are unchanged: screens key their
      // loaders on `perms`, so a fresh-but-equal array every
      // revalidation (15 min / foreground / token refresh) used to
      // reload five screens' data for nothing.
      setPerms((previous) =>
        JSON.stringify(previous) === JSON.stringify(commit.perms) ? previous : commit.perms,
      );
      setError(commit.error);
    }
  }, []);

  // Opening-mosaic name from the local cache (no network): read once
  // a session exists, identity-guarded so a late answer for a previous
  // user is dropped, and cleared with the context on user change.
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const refreshCachedOrgName = useCallback((userId: string) => {
    void cachedOrganizationName(localeRef.current)
      .then((name) => {
        if (sessionUserId.current === userId) setCachedOrgName(name);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    applyDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    void (async () => {
      await SecureStore.deleteItemAsync(LEGACY_ORG_KEY).catch(() => undefined);
      const savedLocale = await readPref(LOCALE_KEY);
      if (savedLocale === "en" || savedLocale === "ar") setLocale(savedLocale);
      // Bounded (pentest5): a hung storage/network read must not pin
      // the app on the loading screen; the listener can still deliver
      // the session afterwards.
      const { data } = await withTimeout(supabase.auth.getSession(), 10_000).catch(() => ({
        data: { session: null },
      }));
      // Restore race guard (pentest5): a deep-link sign-in/out that
      // the listener already processed wins over this stale read.
      const restoredUserId = data.session?.user.id ?? null;
      if (
        !shouldApplyRestoredSession(
          restoredUserId,
          listenerDelivery.current.userId,
          listenerDelivery.current.fired,
        )
      ) {
        setReady(true);
        return;
      }
      sessionUserId.current = restoredUserId;
      // Scope before context loads, so a restored session can read its
      // cached context/permissions and enter the app fully offline.
      if (data.session) setOfflineScope({ userId: data.session.user.id, orgId: NO_ORG });
      setSession(data.session);
      if (data.session) refreshCachedOrgName(data.session.user.id);
      if (data.session && isConfigured) {
        // A restored session never claims invitations automatically
        // (wave324 vuln 7/8): consent is explicit per organization.
        await loadContext();
      }
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      listenerDelivery.current = { fired: true, userId: next?.user.id ?? null };
      // A different user (or sign-out) invalidates the previous context in
      // the same commit as the session change; a token refresh for the
      // same user keeps it, so the UI does not flicker every hour.
      if (sessionUserId.current !== (next?.user.id ?? null)) {
        // Kill every data request started under the previous user
        // (wave335 Expo-2) before anything loads for the new one.
        abortInFlightRequests();
        const previousUserId = sessionUserId.current;
        sessionUserId.current = next?.user.id ?? null;
        // A different user never inherits the previous org choice.
        chosenOrgId.current = null;
        generation.current += 1;
        setCtx(null);
        setOrgState(null);
        setCachedOrgName(null);
        setPerms([]);
        // A different user (or sign-out) seals the previous scope: its
        // cached reads are wiped, and its queued writes stay persisted
        // under that user's keys — never sent under the new user, and
        // resumed only if that same user signs back in.
        if (previousUserId) void clearOfflineCacheForUser(previousUserId);
        setOfflineScope(next ? { userId: next.user.id, orgId: NO_ORG } : null);
      }
      setSession(next);
      if (next) refreshCachedOrgName(next.user.id);
      // A token refresh for the same user changes no membership or
      // permission: reloading context here cost my_context +
      // my_permissions every hour and, via a fresh perms array,
      // reloaded every perms-keyed screen. Foreground/15-minute
      // revalidation above still bounds revocation latency.
      // INITIAL_SESSION joins the startup load via loadContext's
      // in-flight dedupe instead of paying for a second one.
      if (next && isConfigured && event !== "TOKEN_REFRESHED") {
        // Sign-in never claims invitations automatically (wave324
        // vuln 7); context loads directly.
        void loadContext();
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [loadContext, refreshCachedOrgName]);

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
      identityKey: `${session?.user.id ?? ""}:${org?.organization_id ?? ""}`,
      configured: isConfigured,
      session,
      ctx,
      org,
      cachedOrgName,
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
        chosenOrgId.current = next.organization_id;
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
        let wiped: boolean | null = null;
        let keysCleared: boolean | null = null;
        let cacheCleared = true;
        if (options?.wipeAll) {
          // Explicit wipe-all: every user's offline cache, queue and
          // quarantine on this device, the locale preference and
          // non-sensitive seen-flags. All key material is deleted too
          // (pentest3-7 crypto-shredding, adapted to per-user
          // keyrings): wipe-all has already removed every user's
          // sealed queue, so no remnant ciphertext in a WAL frame
          // stays decryptable. Key material is deleted ONLY when the
          // wipe itself succeeded — deleting it after a failed wipe
          // would orphan surviving ciphertext forever — and the
          // memoized in-memory copies are reset with it, so later
          // writes in this process seal under fresh keyrings that are
          // actually persisted (pentest3-7 retest).
          //
          // Which keyrings exist is collected BEFORE the wipe, from
          // the offline data keys themselves (each names its user
          // segment) plus the current user, whose keyring/marker may
          // exist with no data keys left. On web the key store is
          // AsyncStorage and enumerates, so every keyring/marker/
          // high-water entry is found directly. On native SecureStore
          // cannot enumerate: a former user with a keyring but no
          // remaining data keys is not discoverable here — their
          // keyring alone decrypts nothing once the wipe removed
          // every ciphertext, and it is overwritten if they return.
          // Markers go with the keyrings: a marker without its
          // keyring would refuse fresh keyring generation forever.
          const keyMaterial = new Set<string>([OFFLINE_ENCRYPTION_KEY_NAME]);
          const segments = new Set<string>();
          if (userId) segments.add(encodeSegment(userId));
          const dataKeys = encryptedStore.getAllKeys
            ? await encryptedStore.getAllKeys().catch(() => [] as string[])
            : [];
          for (const key of dataKeys) {
            if (!isOfflineDataKey(key)) continue;
            const segment = scopeUserSegment(key);
            if (segment) segments.add(segment);
            keyMaterial.add(highWaterNameFor(key));
          }
          if (Platform.OS === "web") {
            const stored = await AsyncStorage.getAllKeys().catch(() => [] as string[]);
            for (const key of stored) {
              if (
                key.startsWith("madrasti.offline.kr.v2.") ||
                key.startsWith("madrasti.offline.migrated.v2.") ||
                key.startsWith("madrasti.offline.hw.v2.")
              ) {
                keyMaterial.add(key);
              }
            }
          }
          for (const segment of segments) {
            keyMaterial.add(keyringNameFor(segment));
            keyMaterial.add(migrationMarkerNameFor(segment));
          }
          // wipeAllOfflineData resolves false when it could not
          // enumerate/delete (it does not throw for that), so its
          // boolean is the success signal — never discard it.
          wiped = await wipeAllOfflineData().catch(() => false);
          if (wiped) {
            // Reported, never swallowed (pentest5): a failed key
            // deletion means key material may survive, and the
            // sign-out must not claim the device is clean.
            try {
              keysCleared = await deleteKeyMaterial(encryptionKeyStore, keyMaterial);
            } finally {
              // Unknown key-store state: resetting forces a reload, so
              // the next write uses whatever key material is truly
              // persisted (or creates and persists fresh keyrings if
              // the deletions landed).
              encryptedStore.resetKey();
            }
          }
          await SecureStore.deleteItemAsync(LOCALE_KEY).catch(() => undefined);
          // Comfort choices and help state live in SecureStore on
          // native and AsyncStorage on web (local-prefs.ts); wipe-all
          // removes both copies, like the locale and seen-flags.
          await SecureStore.deleteItemAsync(COMFORT_STORAGE_KEY).catch(() => undefined);
          await SecureStore.deleteItemAsync(HELP_STORAGE_KEY).catch(() => undefined);
          await AsyncStorage.multiRemove([
            LEGACY_ORG_KEY,
            "madrasti.entrance.seen",
            ONBOARDING_SEEN_KEY,
            COMFORT_STORAGE_KEY,
            HELP_STORAGE_KEY,
            "lov.notifications.primer",
          ]).catch(() => undefined);
        } else if (userId) {
          // Cached reads are wiped on sign-out; queued writes remain
          // sealed (encrypted) under this user's scope and resume
          // only if the same user signs back in. The result is
          // reported to the caller, never swallowed (Expo-6).
          cacheCleared = await clearOfflineCacheForUser(userId).catch(() => false);
        }
        setOfflineScope(null);
        // Server revocation first (normal sign-out unchanged), then the
        // local session is cleared unconditionally: supabase-js removes
        // the persisted session itself only when the global sign-out
        // reaches the server, so an offline/failed sign-out could
        // otherwise leave a restorable session in secure storage on a
        // shared device. scope:"local" deletes it through the client's
        // own atomic secure storage and emits SIGNED_OUT. Both steps
        // are bounded so a dead connection cannot hang the UI, and
        // neither touches other users' sealed queues (only the explicit
        // wipe-all above deletes those).
        const outcome = await signOutRevokingThenClearingLocal({
          revokeServerSession: () => withTimeout(supabase.auth.signOut(), 8_000),
          clearLocalSession: () => withTimeout(supabase.auth.signOut({ scope: "local" }), 8_000),
          // A deep-link sign-in as another user during the revocation
          // wait must not lose its session to this late local clear
          // (wave335 Expo-2).
          shouldClearLocal: () => sessionUserId.current === userId,
        });
        // Belt and braces: even if both storage deletes somehow failed,
        // the in-memory session/context end here and the UI leaves the
        // signed-in screens. (A persisted remnant after a failed local
        // delete would still need the storage layer to recover; the
        // local clear above is what removes it.)
        if (!outcome.skippedLocalClear) {
          sessionUserId.current = null;
          generation.current += 1;
          setCtx(null);
          setOrgState(null);
          setCachedOrgName(null);
          setPerms([]);
          setSession(null);
        }
        // Reported, not swallowed (wave335 Expo-6): the UI tells the
        // user plainly when wipe/local-clear did not complete instead
        // of navigating away as if the device were clean.
        return {
          wiped,
          keysCleared,
          cacheCleared,
          serverRevoked: outcome.serverRevoked,
          localCleared: outcome.localCleared,
          complete:
            (wiped === null || wiped) &&
            (keysCleared === null || keysCleared) &&
            cacheCleared &&
            (outcome.localCleared || outcome.skippedLocalClear),
        };
      },
    }),
    [ready, session, ctx, org, cachedOrgName, perms, locale, error, loadContext],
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
