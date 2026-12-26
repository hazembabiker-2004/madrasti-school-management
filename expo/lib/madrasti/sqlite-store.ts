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
// Erasure (pentest3-7): values are ciphertext and the device key may
// survive a wipe (it lives in the secure store, deleted separately),
// so deleted rows must not be recoverable from the database file or
// its WAL. secure_delete zeroes freed content in place on every
// DELETE/REPLACE; a debounced wal_checkpoint(TRUNCATE) discards the
// pre-delete page images still sitting in the WAL; and when a delete
// empties the table (wipe-all / last user's clear) an immediate
// checkpoint + VACUUM + checkpoint rebuilds the file so no freelist
// pages remain. Compaction is best-effort: the delete itself has
// already committed, so a compaction failure never fails the caller,
// and secure_delete has still zeroed the freed content.
//
// Migration: on first open, legacy AsyncStorage entries under the
// offline prefix are copied in one transaction, verified by count,
// and only then removed from AsyncStorage. If SQLite cannot open at
// all, every operation falls back to the legacy store so the app
// keeps working exactly as it did before this wave — but never
// silently (wave335 Expo-9): the fallback is reported through
// onDegraded so the UI can say storage is weaker, the open is
// retried on a later operation instead of being memoized forever,
// and enumeration/deletion always include BOTH stores so migration
// remnants left in AsyncStorage (a removal that failed, a copy made
// before a crash) are counted by wipe/clear instead of resurrecting
// after the wipe that missed them.
//
// Fallback reconciliation (pentest5): writes/deletes served by the
// legacy store while SQLite is unavailable are NEWER than whatever
// SQLite holds, but the old remnant sweep used INSERT OR IGNORE —
// the stale SQLite row won and the newer fallback value was deleted
// unread; a fallback delete likewise resurrected from SQLite. Every
// fallback mutation is now journaled in the legacy store
// (FALLBACK_JOURNAL_KEY: set/delete per key), and the next
// successful open replays the journal over SQLite (REPLACE for
// journaled sets, DELETE for journaled deletes) before clearing it.
// Non-journaled remnants keep the old OR IGNORE rule: they are
// pre-migration copies, and SQLite stays authoritative for them.
// Operation-level SQLite failures (disk full, corrupt page) after a
// successful open degrade the same way (pentest5): the operation is
// served by legacy + journal, onDegraded fires, and the next open
// attempt reconciles; a later successful open fires onRecovered so
// the banner flag clears instead of sticking for the process.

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
/** Legacy-side journal of fallback mutations awaiting reconciliation. */
const FALLBACK_JOURNAL_KEY = "__madrasti_sqlite_fallback_v1";

type FallbackJournal = { set: Record<string, number>; del: Record<string, number> };

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA secure_delete = ON;
CREATE TABLE IF NOT EXISTS madrasti_kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS madrasti_kv_updated ON madrasti_kv (updated_at);
`;

/** Coalesce WAL checkpoints after bursts of deletes (wipe loops). */
const CHECKPOINT_DELAY_MS = 250;

export function createSqliteStore(
  openDb: () => Promise<SqliteDb>,
  legacy: KeyValueStore,
  now: () => number = Date.now,
  onDegraded?: () => void,
  onRecovered?: () => void,
): KeyValueStore & { isDegraded: () => boolean } {
  let ready: Promise<SqliteDb | null> | null = null;
  let degraded = false;
  let lastOpenFailureAt = 0;
  let checkpointTimer: ReturnType<typeof setTimeout> | null = null;

  async function checkpoint(opened: SqliteDb): Promise<void> {
    try {
      await opened.execAsync("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Best-effort erasure hygiene; see header. The next delete or
      // the empty-table compaction retries it.
    }
  }

  function scheduleCheckpoint(opened: SqliteDb): void {
    if (checkpointTimer !== null) clearTimeout(checkpointTimer);
    checkpointTimer = setTimeout(() => {
      checkpointTimer = null;
      void checkpoint(opened);
    }, CHECKPOINT_DELAY_MS);
    // Never keep a Node/Bun process (tests, tooling) alive for this.
    (checkpointTimer as { unref?: () => void }).unref?.();
  }

  /** Wipe-all left nothing but the migration marker: rebuild the file. */
  async function compactIfEmpty(opened: SqliteDb): Promise<void> {
    try {
      const row = await opened.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) AS n FROM madrasti_kv WHERE key != ?",
        [MIGRATED_KEY],
      );
      if (!row || row.n !== 0) return;
      if (checkpointTimer !== null) {
        clearTimeout(checkpointTimer);
        checkpointTimer = null;
      }
      await checkpoint(opened);
      await opened.execAsync("VACUUM;");
      await checkpoint(opened);
    } catch {
      // Best-effort; secure_delete already zeroed the freed pages.
    }
  }

  async function readJournal(): Promise<FallbackJournal> {
    try {
      const raw = await legacy.getItem(FALLBACK_JOURNAL_KEY);
      if (!raw) return { set: {}, del: {} };
      const parsed = JSON.parse(raw) as Partial<FallbackJournal>;
      const clean = (value: unknown): Record<string, number> => {
        if (typeof value !== "object" || value === null) return {};
        const out: Record<string, number> = {};
        for (const [key, at] of Object.entries(value)) {
          if (key.startsWith(LEGACY_PREFIX) && typeof at === "number") out[key] = at;
        }
        return out;
      };
      return { set: clean(parsed.set), del: clean(parsed.del) };
    } catch {
      return { set: {}, del: {} };
    }
  }

  async function writeJournal(journal: FallbackJournal): Promise<void> {
    if (Object.keys(journal.set).length === 0 && Object.keys(journal.del).length === 0) {
      await legacy.removeItem(FALLBACK_JOURNAL_KEY).catch(() => undefined);
      return;
    }
    await legacy.setItem(FALLBACK_JOURNAL_KEY, JSON.stringify(journal));
  }

  /** Record one fallback mutation; best-effort beside the data write. */
  async function journalFallback(kind: "set" | "del", key: string): Promise<void> {
    if (!key.startsWith(LEGACY_PREFIX)) return;
    try {
      const journal = await readJournal();
      journal[kind][key] = now();
      delete journal[kind === "set" ? "del" : "set"][key];
      await writeJournal(journal);
    } catch {
      // The data write itself already landed in legacy; a lost journal
      // entry only weakens reconciliation for this key (documented).
    }
  }

  /**
   * Replay journaled fallback mutations over SQLite (pentest5): the
   * fallback value is newer, so it REPLACEs; a journaled delete
   * deletes the SQLite row instead of resurrecting it. Runs on every
   * successful open, before ordinary reads/writes resume.
   */
  async function reconcileFallback(db: SqliteDb): Promise<void> {
    const journal = await readJournal();
    const sets = Object.keys(journal.set);
    const dels = Object.keys(journal.del);
    if (sets.length === 0 && dels.length === 0) return;
    for (const key of dels) {
      await db.runAsync("DELETE FROM madrasti_kv WHERE key = ?", [key]);
      await legacy.removeItem(key).catch(() => undefined);
    }
    for (const key of sets) {
      const value = await legacy.getItem(key).catch(() => null);
      if (value !== null) {
        await db.runAsync(
          "INSERT OR REPLACE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
          [key, value, now()],
        );
      }
      await legacy.removeItem(key).catch(() => undefined);
    }
    await legacy.removeItem(FALLBACK_JOURNAL_KEY).catch(() => undefined);
  }

  async function migrate(db: SqliteDb): Promise<void> {
    const done = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM madrasti_kv WHERE key = ?",
      [MIGRATED_KEY],
    );
    if (done) {
      // Sweep migration remnants (Expo-9): a legacy removal that
      // failed after the marker was set would otherwise strand copies
      // in AsyncStorage that enumeration (SQLite-only) never counted.
      const remnants = ((await legacy.getAllKeys?.().catch(() => [])) ?? []).filter((key) =>
        key.startsWith(LEGACY_PREFIX),
      );
      for (const key of remnants) {
        // Copy-then-delete: deleting a remnant unread would lose
        // queued work. Journaled fallback writes were already
        // reconciled with REPLACE (pentest5); what remains here is a
        // non-journaled pre-migration copy, so INSERT OR IGNORE keeps
        // the SQLite row authoritative when both exist.
        const value = await legacy.getItem(key).catch(() => null);
        if (value !== null) {
          await db.runAsync(
            "INSERT OR IGNORE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
            [key, value, now()],
          );
        }
        await legacy.removeItem(key).catch(() => undefined);
      }
      return;
    }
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
    // in SQLite can never be undone by resurrecting AsyncStorage. A
    // removal failure is not fatal here — the remnant sweep above and
    // dual-store enumeration/deletion below keep it visible to wipe.
    for (const key of keys) await legacy.removeItem(key).catch(() => undefined);
  }

  function db(): Promise<SqliteDb | null> {
    // A failed open is retried after a cooldown (Expo-9), not memoized
    // for the process lifetime: a transient failure must not pin the
    // app to weaker storage until restart.
    if (!ready && degraded && now() - lastOpenFailureAt < 60_000) {
      return Promise.resolve(null);
    }
    ready ??= (async () => {
      try {
        const opened = await openDb();
        await opened.execAsync(SCHEMA);
        // Journal first: the migration remnant sweep must never see
        // (and OR-IGNORE-delete) a journaled fallback value before
        // reconciliation has replayed it with REPLACE.
        await reconcileFallback(opened);
        await migrate(opened);
        if (degraded) {
          degraded = false;
          onRecovered?.();
        }
        return opened;
      } catch {
        ready = null;
        degraded = true;
        lastOpenFailureAt = now();
        onDegraded?.();
        return null; // fall back to legacy; reported, never silent
      }
    })();
    return ready;
  }

  /** SQLite failed mid-operation: degrade, report, serve from legacy. */
  function degradeFromOperation(): void {
    ready = null;
    if (!degraded) {
      degraded = true;
      onDegraded?.();
    }
    lastOpenFailureAt = now();
  }

  return {
    async getItem(key) {
      const opened = await db();
      if (!opened) return legacy.getItem(key);
      try {
        const row = await opened.getFirstAsync<{ value: string }>(
          "SELECT value FROM madrasti_kv WHERE key = ?",
          [key],
        );
        return row?.value ?? null;
      } catch {
        degradeFromOperation();
        return legacy.getItem(key);
      }
    },
    async setItem(key, value) {
      const opened = await db();
      if (!opened) {
        await legacy.setItem(key, value);
        await journalFallback("set", key);
        return;
      }
      try {
        await opened.runAsync(
          "INSERT OR REPLACE INTO madrasti_kv (key, value, updated_at) VALUES (?, ?, ?)",
          [key, value, now()],
        );
      } catch {
        // Never lose the write to a SQLite hiccup: legacy + journal,
        // reconciled over SQLite on the next successful open.
        degradeFromOperation();
        await legacy.setItem(key, value);
        await journalFallback("set", key);
      }
    },
    async removeItem(key) {
      const opened = await db();
      if (!opened) {
        await legacy.removeItem(key);
        await journalFallback("del", key);
        return;
      }
      try {
        await opened.runAsync("DELETE FROM madrasti_kv WHERE key = ?", [key]);
      } catch {
        degradeFromOperation();
        await legacy.removeItem(key).catch(() => undefined);
        await journalFallback("del", key);
        return;
      }
      // Dual-store delete (Expo-9): a migration remnant of this key in
      // AsyncStorage must die with the SQLite row, or a later fallback
      // resurrects what wipe/clear believed deleted.
      await legacy.removeItem(key).catch(() => undefined);
      // Erasure hygiene (pentest3-7): drop pre-delete WAL frames, and
      // rebuild the file outright when this was the last row.
      scheduleCheckpoint(opened);
      await compactIfEmpty(opened);
    },
    async getAllKeys() {
      const opened = await db();
      const legacyKeys = ((await legacy.getAllKeys?.().catch(() => [])) ?? []).filter((key) =>
        key.startsWith(LEGACY_PREFIX),
      );
      if (!opened) return legacyKeys;
      const rows = await opened.getAllAsync<{ key: string }>(
        "SELECT key FROM madrasti_kv WHERE key != ?",
        [MIGRATED_KEY],
      );
      // Union of both stores (Expo-9): wipe/clear counts remnants too.
      return [...new Set([...rows.map((row) => row.key), ...legacyKeys])];
    },
    isDegraded: () => degraded,
  };
}
