// Device-local preference storage for comfort + help state.
//
// Native: SecureStore (Keychain/Keystore, WHEN_UNLOCKED_THIS_DEVICE_
// ONLY, the same options session.tsx uses for the locale), so the
// values never migrate to another device through a backup restore.
// Web has no SecureStore, so AsyncStorage's localStorage backend
// holds them; the values are display choices and screen keys only
// (no user, no school, no secret), and the web limit is the same one
// documented for the offline key material in session.tsx.
//
// Storage modules are imported lazily: a static AsyncStorage /
// SecureStore import pulls native code into the bun test renderer
// (the same reason onboarding.tsx and login.tsx lazy-load theirs).
// Every operation is best-effort and reports honestly: a failed
// write returns false so the UI can say the choice applied for now
// but was not saved, instead of pretending.

import { Platform } from "react-native";

type PrefStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

let storePromise: Promise<PrefStore | null> | null = null;

function loadStore(): Promise<PrefStore | null> {
  if (!storePromise) {
    storePromise = (async (): Promise<PrefStore | null> => {
      try {
        if (Platform.OS === "web") {
          const mod = await import("@react-native-async-storage/async-storage");
          const storage = mod.default;
          return {
            getItem: (key) => storage.getItem(key),
            setItem: (key, value) => storage.setItem(key, value),
            removeItem: (key) => storage.removeItem(key),
          };
        }
        const SecureStore = await import("expo-secure-store");
        const options = {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        } as const;
        return {
          getItem: (key) => SecureStore.getItemAsync(key, options),
          setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
          removeItem: (key) => SecureStore.deleteItemAsync(key, options),
        };
      } catch {
        return null;
      }
    })();
  }
  return storePromise;
}

/** Read a stored preference; null when absent or unreadable. Never throws. */
export async function readLocalPref(key: string): Promise<string | null> {
  try {
    const store = await loadStore();
    return store ? await store.getItem(key) : null;
  } catch {
    return null;
  }
}

/** Persist a preference; false when storage refused (choice still applies). */
export async function writeLocalPref(key: string, value: string): Promise<boolean> {
  try {
    const store = await loadStore();
    if (!store) return false;
    await store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
