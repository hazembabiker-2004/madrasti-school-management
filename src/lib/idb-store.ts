/**
 * IndexedDB-backed durable store for the web/PWA offline layer
 * (wave325) — the web equivalent of the app's SQLite database.
 *
 * Why: places Madrasti runs lose internet for days. localStorage is
 * small, synchronous, and evictable; IndexedDB is the browser's real
 * database — transactional, far larger quota, and persistent across
 * restarts. The offline core speaks a synchronous key/value contract,
 * so this adapter keeps an in-memory map (seeded synchronously from
 * the localStorage mirror so first paint never waits), writes through
 * to both IndexedDB and the mirror, and hydrates from IndexedDB
 * asynchronously. Deletions write tombstones so a purge can never be
 * resurrected by a late hydration, and the mirror's storage events
 * keep other tabs in step.
 *
 * Isolation contract is unchanged from offline-core: keys carry
 * user+organization, envelopes repeat identity, no secrets are stored
 * here, and sign-out/user-switch purges everything. Honest limit:
 * web values are NOT encrypted at rest (the synchronous contract and
 * a key beside the ciphertext would only obfuscate); the Expo app
 * encrypts with a SecureStore key. Browser-profile access is the
 * trust boundary on web.
 */

import { createLocalStorageStore, type KeyValueStore } from "@/lib/offline-core";

type IdbRecord = { key: string; value: string | null; updatedAt: number };

const DB_NAME = "madrasti-offline";
const STORE_NAME = "kv";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createIndexedDbStore(now: () => number = Date.now): KeyValueStore {
  const mirror = createLocalStorageStore();
  const map = new Map<string, string>();
  for (const key of mirror.keys()) {
    const value = mirror.get(key);
    if (value !== null) map.set(key, value);
  }

  // Keys removed before hydration finishes must never be resurrected
  // by it (purge-on-user-switch racing the first IndexedDB read).
  const removedBeforeHydration = new Set<string>();
  let hydrated = false;
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const db = () => (dbPromise ??= openDb());

  const writeIdb = (record: IdbRecord) => {
    void db().then((opened) => {
      if (!opened) return;
      try {
        opened.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(record);
      } catch {
        // Mirror already holds the value; verified callers read back.
      }
    });
  };

  // Hydrate from IndexedDB: records the mirror lost (eviction, quota)
  // come back; tombstones remove anything a purge already deleted.
  const whenReady = db().then(
    (opened) =>
      new Promise<void>((resolve) => {
        if (!opened) {
          hydrated = true;
          return resolve();
        }
        try {
          const request = opened
            .transaction(STORE_NAME, "readonly")
            .objectStore(STORE_NAME)
            .getAll();
          request.onsuccess = () => {
            for (const record of request.result as IdbRecord[]) {
              if (record.value === null || removedBeforeHydration.has(record.key)) {
                map.delete(record.key);
                mirror.remove(record.key);
              } else if (!map.has(record.key)) {
                map.set(record.key, record.value);
                mirror.set(record.key, record.value);
              }
            }
            hydrated = true;
            resolve();
          };
          request.onerror = () => {
            hydrated = true;
            resolve();
          };
        } catch {
          // Mirror-only operation remains correct, just less durable.
          hydrated = true;
          resolve();
        }
      }),
  );

  // Multi-tab: another tab's mirror write updates this tab's map.
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (!event.key) return;
      if (event.newValue === null) map.delete(event.key);
      else map.set(event.key, event.newValue);
    });
  }

  return {
    get: (key) => map.get(key) ?? mirror.get(key),
    set(key, value) {
      mirror.set(key, value);
      // Only claim the value in memory once a durable copy verified:
      // if the mirror write was swallowed (quota/blocked), the
      // read-back in saveQueue must fail visibly instead of the map
      // pretending the queue is saved. IndexedDB still gets its
      // write and a later hydration may restore it.
      if (mirror.get(key) === value) map.set(key, value);
      else map.delete(key);
      writeIdb({ key, value, updatedAt: now() });
    },
    remove(key) {
      if (!hydrated) removedBeforeHydration.add(key);
      map.delete(key);
      mirror.remove(key);
      writeIdb({ key, value: null, updatedAt: now() });
    },
    keys: () => [...new Set([...map.keys(), ...mirror.keys()])],
    whenReady,
  };
}
