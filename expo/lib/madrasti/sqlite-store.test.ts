import { describe, expect, test } from "bun:test";

import type { KeyValueStore } from "./secure-storage";
import { createSqliteStore, type SqliteDb } from "./sqlite-store";

/** In-memory stand-in honouring the exact SQL shapes the store uses. */
function fakeDb(): SqliteDb & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    execAsync: async () => {},
    runAsync: async (sql, params) => {
      const [key, value] = params as [string, string];
      if (sql.startsWith("DELETE")) rows.delete(key);
      else if (sql.includes("INSERT OR IGNORE")) {
        if (!rows.has(key)) rows.set(key, value);
      } else rows.set(key, value);
    },
    getFirstAsync: async <T>(_sql: string, params: (string | number)[]) => {
      const value = rows.get(params[0] as string);
      return (value === undefined ? null : { value }) as T | null;
    },
    getAllAsync: async <T>(sql: string, params: (string | number)[]) => {
      const keys = [...rows.keys()].filter((key) =>
        sql.includes("LIKE")
          ? key.startsWith((params[0] as string).replace("%", ""))
          : key !== params[0],
      );
      return keys.map((key) => ({ key })) as T[];
    },
  };
}

function memoryStore(seed: Record<string, string> = {}): KeyValueStore & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => void data.set(key, value),
    removeItem: async (key) => void data.delete(key),
    getAllKeys: async () => [...data.keys()],
  };
}

describe("sqlite offline store", () => {
  test("migrates legacy offline entries once, verified, then removes them", async () => {
    const legacy = memoryStore({
      "madrasti.offline.v1.queue.u1:o1": "cipher-queue",
      "madrasti.offline.v1.cache.u1:o1": "cipher-cache",
      "unrelated.key": "keep-me",
    });
    const db = fakeDb();
    const store = createSqliteStore(async () => db, legacy);
    expect(await store.getItem("madrasti.offline.v1.queue.u1:o1")).toBe("cipher-queue");
    expect(legacy.data.has("madrasti.offline.v1.queue.u1:o1")).toBe(false);
    expect(legacy.data.get("unrelated.key")).toBe("keep-me");
    expect((await store.getAllKeys?.())?.sort()).toEqual([
      "madrasti.offline.v1.cache.u1:o1",
      "madrasti.offline.v1.queue.u1:o1",
    ]);
  });

  test("queue survives days offline and a restart (new store, same db)", async () => {
    const db = fakeDb();
    const day = 24 * 60 * 60 * 1000;
    let now = 1_700_000_000_000;
    const first = createSqliteStore(
      async () => db,
      memoryStore(),
      () => now,
    );
    await first.setItem("madrasti.offline.v1.queue.u1:o1", "marks-day-0");
    now += 6 * day; // internet gone for six days; app restarted
    const restarted = createSqliteStore(
      async () => db,
      memoryStore(),
      () => now,
    );
    expect(await restarted.getItem("madrasti.offline.v1.queue.u1:o1")).toBe("marks-day-0");
    await restarted.setItem("madrasti.offline.v1.queue.u1:o1", "marks-day-6");
    expect(await restarted.getItem("madrasti.offline.v1.queue.u1:o1")).toBe("marks-day-6");
    await restarted.removeItem("madrasti.offline.v1.queue.u1:o1");
    expect(await restarted.getItem("madrasti.offline.v1.queue.u1:o1")).toBeNull();
  });

  test("falls back to legacy store when SQLite cannot open", async () => {
    const legacy = memoryStore({ "madrasti.offline.v1.queue.u1:o1": "legacy" });
    const store = createSqliteStore(async () => {
      throw new Error("no sqlite");
    }, legacy);
    expect(await store.getItem("madrasti.offline.v1.queue.u1:o1")).toBe("legacy");
    await store.setItem("madrasti.offline.v1.queue.u1:o1", "still-works");
    expect(legacy.data.get("madrasti.offline.v1.queue.u1:o1")).toBe("still-works");
  });
});
