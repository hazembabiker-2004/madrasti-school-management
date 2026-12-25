import "react-native-url-polyfill/auto";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";

import { assertSupabaseProject } from "../../integrations/supabase/project-guard";
import type { Database } from "../../integrations/supabase/types";
import { createAtomicStorage } from "./secure-storage";

// Only the publishable/anon key ever ships in the app bundle. It is safe to
// expose because Row Level Security and RPC guards are the authority; a
// service-role or secret key must never be placed in EXPO_PUBLIC_* variables.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

// Fail fast on any configured-but-wrong project (or a secret key in the
// bundle): the placeholder client below exists only for the fully
// unconfigured build, which the session layer reports as not configured
// instead of silently talking to the wrong backend.
function checkConfigured(): boolean {
  if (!url && !publishableKey) return false;
  assertSupabaseProject({ url, key: publishableKey });
  return publishableKey.length > 10;
}

export const isConfigured = checkConfigured();

// SecureStore rejects values over ~2 KB and a Supabase session is larger,
// so the session is stored chunked — atomically, with the pointer key as
// the single commit point (see secure-storage.ts). Web falls back to
// AsyncStorage (localStorage), matching the web app's session handling.
const secureStorage: SupportedStorage = createAtomicStorage({
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
});

export const supabase = createClient<Database>(
  url || "https://placeholder.supabase.co",
  publishableKey || "placeholder",
  {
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
