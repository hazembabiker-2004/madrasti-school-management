import "react-native-url-polyfill/auto";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";

import { assertSupabaseProject } from "../../integrations/supabase/project-guard";
import type { Database } from "../../integrations/supabase/types";
import { assertPublicSupabaseKey } from "./key-guard";
import { createAuthTimeoutFetch, createRequestTracker } from "./offline-core";
import { createAtomicStorage } from "./secure-storage";

export { assertPublicSupabaseKey };

// Only the publishable/anon key ever ships in the app bundle. It is safe to
// expose because Row Level Security and RPC guards are the authority; a
// service-role or secret key must never be placed in EXPO_PUBLIC_* variables.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
// Expected project ref from the build environment (EAS env / local
// build shell), never committed. A release build with a hosted URL
// but no expected ref fails closed in the guard below.
const expectedProjectRef = process.env.EXPO_PUBLIC_EXPECTED_SUPABASE_PROJECT_REF ?? "";

// Fail fast on any configured-but-wrong project (or a secret key in the
// bundle): the placeholder client below exists only for the fully
// unconfigured build, which the session layer reports as not configured
// instead of silently talking to the wrong backend.
function checkConfigured(): boolean {
  if (!url && !publishableKey) return false;
  if (publishableKey) assertPublicSupabaseKey(publishableKey);
  // Production builds refuse localhost outright (pentest5): a release
  // bundle must never send session traffic to a loopback listener.
  const production = typeof __DEV__ === "undefined" || !__DEV__;
  assertSupabaseProject({ url, key: publishableKey, expectedProjectRef, production });
  return publishableKey.length > 10;
}

export const isConfigured = checkConfigured();

// SecureStore rejects values over ~2 KB and a Supabase session is larger,
// so the session is stored chunked — atomically, with the pointer key as
// the single commit point (see secure-storage.ts). Web falls back to
// AsyncStorage (localStorage), matching the web app's session handling.
// WHEN_UNLOCKED_THIS_DEVICE_ONLY: the session never migrates to a new
// device through a backup restore; a restored phone signs in fresh.
const SECURE_STORE_OPTIONS = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
} as const;

const secureStorage: SupportedStorage = createAtomicStorage({
  getItem: (key) => SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS),
  removeItem: (key) => SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS),
});

/**
 * Every data request (PostgREST/RPC/storage) is tracked so a session
 * switch can abort them all at once (wave335 Expo-2): work started
 * under the previous user must not complete — or write — under the
 * new user's token. Auth endpoints are excluded: aborting sign-in /
 * token-refresh mid-flight would break the session change itself.
 */
const requestTracker = createRequestTracker(
  // Auth calls bypass the abort tracker but get a hard deadline with
  // real cancellation (pentest5) instead of hanging forever.
  createAuthTimeoutFetch((input, init) => fetch(input as string, init)),
  (requestUrl) => !requestUrl.includes("/auth/v1/"),
);

/** Abort every in-flight data request; called on user change/sign-out. */
export function abortInFlightRequests(): number {
  return requestTracker.abortAll();
}

export const supabase = createClient<Database>(
  url || "https://placeholder.supabase.co",
  publishableKey || "placeholder",
  {
    global: { fetch: requestTracker.fetch },
    auth: {
      storage: Platform.OS === "web" ? AsyncStorage : secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      // PKCE for client-requested recovery links; credential deep
      // links are consumed only by the set-password screen after
      // strict parsing and explicit confirmation. Fragment
      // access/refresh tokens are refused (any app can claim the
      // custom scheme); invitations must use token_hash links.
      flowType: "pkce",
      detectSessionInUrl: false,
    },
  },
);

// Refresh tokens only while the app is foregrounded (Supabase RN guidance).
if (Platform.OS !== "web") {
  AppState.addEventListener("change", (state) => {
    if (state === "active") void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
