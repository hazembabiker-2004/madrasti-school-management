import "react-native-url-polyfill/auto";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";

// Only the publishable/anon key ever ships in the app bundle. It is safe to
// expose because Row Level Security and RPC guards are the authority; a
// service-role or secret key must never be placed in EXPO_PUBLIC_* variables.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

export const isConfigured = url.startsWith("https://") && publishableKey.length > 10;

// SecureStore rejects values over ~2 KB and a Supabase session is larger, so
// values are split into numbered chunks with a count key. Web falls back to
// AsyncStorage (localStorage), matching the web app's session handling.
const CHUNK = 1800;

const secureStorage: SupportedStorage = {
  async getItem(key: string) {
    const count = Number((await SecureStore.getItemAsync(`${key}.n`)) ?? "0");
    if (!count) return SecureStore.getItemAsync(key);
    let value = "";
    for (let i = 0; i < count; i += 1) {
      value += (await SecureStore.getItemAsync(`${key}.${i}`)) ?? "";
    }
    return value || null;
  },
  async setItem(key: string, value: string) {
    const chunks = Math.ceil(value.length / CHUNK);
    await SecureStore.setItemAsync(`${key}.n`, String(chunks));
    for (let i = 0; i < chunks; i += 1) {
      await SecureStore.setItemAsync(`${key}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
    }
  },
  async removeItem(key: string) {
    const count = Number((await SecureStore.getItemAsync(`${key}.n`)) ?? "0");
    await SecureStore.deleteItemAsync(`${key}.n`);
    await SecureStore.deleteItemAsync(key);
    for (let i = 0; i < count; i += 1) {
      await SecureStore.deleteItemAsync(`${key}.${i}`);
    }
  },
};

export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  publishableKey || "placeholder",
  {
    auth: {
      storage: Platform.OS === "web" ? AsyncStorage : secureStorage,
      autoRefreshToken: true,
      persistSession: true,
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
