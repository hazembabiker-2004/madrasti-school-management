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
 * Deletion proof (pentest5): a tombstone put is asynchronous, so a
 * tab closing — or the put failing — between sign-out purge and the
 * IndexedDB commit used to leave the old value record in place, and
 * the next load's hydration resurrected the signed-out person's
 * offline data into the mirror. remove() therefore first writes a
 * synchronous deletion witness into localStorage (verified by
 * read-back) before touching anything else: while a witness stands,
 * get()/keys()/hydration/storage-events all treat the key as deleted
 * and hydration re-issues the tombstone. The witness is cleared only
 * when the tombstone transaction actually commits (tx.oncomplete) or
 * a newer set() supersedes the deletion. flushDeletes() lets
 * sign-out await that commit (bounded; the witness covers a timeout
 * or a failed put). Honest limit: if localStorage itself is blocked
 * or full, no witness can stand and the asynchronous tombstone is
 * the only proof — the same blocked storage also holds no mirror
 * copy, so IndexedDB is then the sole store.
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
/**
 * Synchronous deletion witnesses, one per deleted key:
 * `madrasti.offline.deleted.v1:<encoded key>` -> deletion timestamp.
 * Deliberately outside the `madrasti.offline.v1:` data prefix so
 * purgeOffline never mistakes a witness for data (and never deletes
 * the proof before IndexedDB confirms the tombstone).
 */
const WITNESS_PREFIX = "madrasti.offline.deleted.v1:";
/** Sign-out waits at most this long for tombstone commits. */
const FLUSH_TIMEOUT_MS = 1500;

const witnessKey = (key: string) => `${WITNESS_PREFIX}${encodeURIComponent(key)}`;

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
  const witnessOf = (key: string) => mirror.get(witnessKey(key));
  for (const key of mirror.keys()) {
    if (key.startsWith(WITNESS_PREFIX)) continue;
    // A standing witness means the mirror copy (if any) is a stale
    // leftover of a deletion IndexedDB never confirmed: never seed it.
    if (witnessOf(key) !== null) continue;
    const value = mirror.get(key);
    if (value !== null) map.set(key, value);
  }

  // Keys removed before hydration finishes must never be resurrected
  // by it (purge-on-user-switch racing the first IndexedDB read).
  const removedBeforeHydration = new Set<string>();
  let hydrated = false;
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const db = () => (dbPromise ??= openDb());
  /** In-flight tombstone commits, for flushDeletes(). */
  const pendingDeletes = new Set<Promise<void>>();

  /**
   * Write a value record, last-writer-wins by timestamp: a stale tab
   * whose asynchronous put lands after a newer write (or tombstone)
   * must not roll the record back.
   */
  const writeValue = (record: IdbRecord) => {
    void db().then((opened) => {
      if (!opened) return;
      try {
        const store = opened.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
        const read = store.get(record.key);
        read.onsuccess = () => {
          const existing = read.result as IdbRecord | undefined;
          if (!existing || existing.updatedAt <= record.updatedAt) store.put(record);
        };
      } catch {
        // Incomplete IndexedDB implementation: fall back to the
        // unconditional put. The mirror already holds the value and
        // verified callers read it back either way.
        try {
          opened.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(record);
        } catch {
          // Mirror-only operation remains correct, just less durable.
        }
      }
    });
  };

  /**
   * Commit a tombstone and resolve only when the transaction does.
   * The witness is cleared on commit — and only if it is still the
   * witness this deletion wrote (a newer remove/set owns it now).
   * A record newer than the deletion (another tab legitimately
   * re-created the key after the purge) is kept, not tombstoned.
   */
  const writeTombstone = (key: string, deletedAt: number, witness: string | null) => {
    const done = db().then(
      (opened) =>
        new Promise<void>((resolve) => {
          if (!opened) {
            // No IndexedDB in this browser at all: the mirror was
            // the sole store and its copy is already deleted
            // synchronously, so the deletion is proven and the
            // witness has nothing left to guard. (An open that
            // merely failed/blocked keeps its witness.)
            if (
              typeof indexedDB === "undefined" &&
              witness !== null &&
              witnessOf(key) === witness
            ) {
              mirror.remove(witnessKey(key));
            }
            return resolve();
          }
          try {
            const tx = opened.transaction(STORE_NAME, "readwrite");
            const store = tx.objectStore(STORE_NAME);
            const read = store.get(key);
            read.onsuccess = () => {
              const existing = read.result as IdbRecord | undefined;
              if (!existing || existing.updatedAt <= deletedAt) {
                store.put({ key, value: null, updatedAt: deletedAt } satisfies IdbRecord);
              }
            };
            tx.oncomplete = () => {
              if (witness !== null && witnessOf(key) === witness) {
                mirror.remove(witnessKey(key));
              }
              resolve();
            };
            // Commit failed/aborted: the witness stays standing, so
            // the next load still refuses to resurrect the record
            // and re-issues this tombstone during hydration.
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
          } catch {
            // Incomplete IndexedDB implementation: unconditional
            // tombstone put; the witness stays standing because no
            // commit signal exists to clear it on.
            try {
              opened
                .transaction(STORE_NAME, "readwrite")
                .objectStore(STORE_NAME)
                .put({ key, value: null, updatedAt: deletedAt } satisfies IdbRecord);
            } catch {
              // Witness alone still blocks resurrection.
            }
            resolve();
          }
        }),
    );
    pendingDeletes.add(done);
    void done.then(() => pendingDeletes.delete(done));
    return done;
  };

  // Hydrate from IndexedDB: records the mirror lost (eviction, quota)
  // come back; tombstones and standing witnesses remove anything a
  // purge already deleted.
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
              const witness = witnessOf(record.key);
              if (witness !== null || removedBeforeHydration.has(record.key)) {
                // Deleted, but IndexedDB never confirmed it (the tab
                // closed or the put failed): refuse resurrection and
                // re-issue the tombstone now.
                map.delete(record.key);
                mirror.remove(record.key);
                const deletedAt = Number(witness) || now();
                void writeTombstone(record.key, deletedAt, witness);
              } else if (record.value === null) {
                if (map.has(record.key)) {
                  // Mirror holds a value with no witness standing: a
                  // set() after the deletion cleared the witness, so
                  // the synchronous mirror is newer than this stale
                  // tombstone. Keep it and repair the record.
                  const value = map.get(record.key)!;
                  writeValue({ key: record.key, value, updatedAt: now() });
                }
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

  // Multi-tab: another tab's mirror write updates this tab's map —
  // unless a deletion witness stands for the key, in which case a
  // stale tab's write must not revive it here either.
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (!event.key || event.key.startsWith(WITNESS_PREFIX)) return;
      if (event.newValue === null || witnessOf(event.key) !== null) map.delete(event.key);
      else map.set(event.key, event.newValue);
    });
  }

  return {
    get: (key) => (witnessOf(key) !== null ? null : (map.get(key) ?? mirror.get(key))),
    set(key, value) {
      // A fresh write supersedes any earlier deletion: clear the
      // witness synchronously, before the value lands anywhere.
      mirror.remove(witnessKey(key));
      mirror.set(key, value);
      // Only claim the value in memory once a durable copy verified:
      // if the mirror write was swallowed (quota/blocked), the
      // read-back in saveQueue must fail visibly instead of the map
      // pretending the queue is saved. IndexedDB still gets its
      // write and a later hydration may restore it.
      if (mirror.get(key) === value) map.set(key, value);
      else map.delete(key);
      writeValue({ key, value, updatedAt: now() });
    },
    remove(key) {
      if (!hydrated) removedBeforeHydration.add(key);
      const deletedAt = now();
      // Synchronous proof first, verified by read-back: from this
      // instant the key reads as deleted on every later load, even
      // if this tab dies before the tombstone commits.
      const witness = String(deletedAt);
      // With no IndexedDB in this browser the mirror is the sole
      // store and deleting it below is already synchronous proof;
      // a witness would guard nothing and never clear.
      if (typeof indexedDB !== "undefined") mirror.set(witnessKey(key), witness);
      const proven = witnessOf(key) === witness ? witness : null;
      map.delete(key);
      mirror.remove(key);
      void writeTombstone(key, deletedAt, proven);
    },
    keys: () =>
      [...new Set([...map.keys(), ...mirror.keys()])].filter(
        (key) => !key.startsWith(WITNESS_PREFIX) && witnessOf(key) === null,
      ),
    whenReady,
    async flushDeletes() {
      // Bounded wait for tombstone commits; whatever has not
      // committed by then is still covered by its standing witness,
      // so sign-out never hangs on a wedged IndexedDB.
      await Promise.race([
        Promise.allSettled([...pendingDeletes]),
        new Promise((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS)),
      ]);
    },
  };
}
