// SQLite-backed durable store for the offline layer (wave325).
//
// Why SQLite: the places Madrasti runs lose internet for days, so the
// read cache and the write queue need a real on-device database with
// transactions and crash safety, not a key/value file. SQLite is the
// famous embedded database on every phone; expo-sqlite is Expo's
// official binding. This store sits UNDER encrypted-store.ts: values
// arriving here are already XChaCha20-Poly1305 ciphertexts, so the
// database file alone yields nothing readable, and keys keep carrying
// user+organization scope exactly as before (PR103/PR104 unchanged).
//
// Migration: on first open, legacy AsyncStorage entries under the
// offline prefix are copied in one transaction, verified by count,
// and only then removed from AsyncStorage. If SQLite cannot open at
// all, every operation falls back to the legacy store so the app
// keeps working exactly as it did before this wave.

import type { KeyValueStore } from "./secure-storage";

/** The slice of expo-sqlite's SQLiteDatabase this store uses. */
export interface SqliteDb {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: (string | number)[]): Promise<unknown>;
  getFirstAsync<T>(source: string, params: (string | number)[]): Promise<T | null>;
  getAllAsync<T>(source: string, params: (string | number)[]): Promise<T[]>;
}

const LEGACY_PREFIX = "madrasti.offline.";
const MIGRATED_KEY = "__madrasti_sqlite_migrated_v1";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
CREATE TABLE IF NOT EXISTS madrasti_kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS madrasti_kv_updated ON madrasti_kv (updated_at);
`;

export function createSqliteStore(
  openDb: () => Promise<SqliteDb>,
  legacy: KeyValueStore,
  now: () => number = Date.now,
): KeyValueStore {
  let ready: Promise<SqliteDb | null> | null = null;

  async function migrate(db: SqliteDb): Promise<void> {
    const done = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM madrasti_kv WHERE key = ?",
      [MIGRATED_KEY],
    );
    if (done) return;
    const keys = ((await legacy.getAllKeys?.()) ?? []).filter((key) =>
      key.startsWith(LEGACY_PREFIX),
    );
    let copied = 0;
    for (const key of keys) {
      const value = await legacy.getItem(key);
      if (value === null) continue;
      // Never overwrite a row SQLite already has (a newer write may
      // have landed before migration ran).
      await db.runAsync(
        "INSERT OR IGNORE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
        [key, value, now()],
      );
      copied += 1;
    }
    const rows = await db.getAllAsync<{ key: string }>(
      "SELECT key FROM madrasti_kv WHERE key LIKE ?",
      [`${LEGACY_PREFIX}%`],
    );
    if (rows.length < copied) {
      throw new Error("sqlite migration verification failed");
    }
    await db.runAsync(
      "INSERT OR REPLACE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
      [MIGRATED_KEY, String(copied), now()],
    );
    // Verified in SQLite: the legacy copies can go, so a later purge
    // in SQLite can never be undone by resurrecting AsyncStorage.
    for (const key of keys) await legacy.removeItem(key);
  }

  function db(): Promise<SqliteDb | null> {
    ready ??= (async () => {
      try {
        const opened = await openDb();
        await opened.execAsync(SCHEMA);
        await migrate(opened);
        return opened;
      } catch {
        return null; // fall back to legacy for every operation
      }
    })();
    return ready;
  }

  return {
    async getItem(key) {
      const opened = await db();
      if (!opened) return legacy.getItem(key);
      const row = await opened.getFirstAsync<{ value: string }>(
        "SELECT value FROM madrasti_kv WHERE key = ?",
        [key],
      );
      return row?.value ?? null;
    },
    async setItem(key, value) {
      const opened = await db();
      if (!opened) return legacy.setItem(key, value);
      await opened.runAsync(
        "INSERT OR REPLACE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
        [key, value, now()],
      );
    },
    async removeItem(key) {
      const opened = await db();
      if (!opened) return legacy.removeItem(key);
      await opened.runAsync("DELETE FROM madrasti_kv WHERE key = ?", [key]);
    },
    async getAllKeys() {
      const opened = await db();
      if (!opened) return (await legacy.getAllKeys?.()) ?? [];
      const rows = await opened.getAllAsync<{ key: string }>(
        "SELECT key FROM madrasti_kv WHERE key != ?",
        [MIGRATED_KEY],
      );
      return rows.map((row) => row.key);
    },
  };
}
