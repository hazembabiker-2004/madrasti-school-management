import { afterEach, describe, expect, it, vi } from "vitest";

import { createIndexedDbStore } from "@/lib/idb-store";
import {
  loadQueue,
  readReadCache,
  saveQueue,
  writeReadCache,
  type QueueEntry,
} from "@/lib/offline-core";

type Record_ = { key: string; value: string | null; updatedAt: number };

/** Minimal IndexedDB stand-in: one object store, async callbacks. */
function fakeIndexedDb(records: Map<string, Record_>) {
  const later = (fn: () => void) => setTimeout(fn, 0);
  return {
    open() {
      const request: Record<string, unknown> = {};
      later(() => {
        request["result"] = {
          createObjectStore: () => ({}),
          transaction: () => ({
            objectStore: () => ({
              put: (record: Record_) => records.set(record.key, record),
              getAll: () => {
                const req: Record<string, unknown> = {};
                later(() => {
                  req["result"] = [...records.values()];
                  (req["onsuccess"] as () => void)?.();
                });
                return req;
              },
            }),
          }),
        };
        (request["onupgradeneeded"] as () => void)?.();
        (request["onsuccess"] as () => void)?.();
      });
      return request;
    },
  };
}

function fakeLocalStorage() {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

afterEach(() => vi.unstubAllGlobals());

describe("IndexedDB offline store (multi-day)", () => {
  it("queue and read cache survive six days offline and a restart", async () => {
    const records = new Map<string, Record_>();
    const storage = fakeLocalStorage();
    vi.stubGlobal("indexedDB", fakeIndexedDb(records));
    vi.stubGlobal("window", { localStorage: storage, addEventListener: () => {} });
    const id = { userId: "u1", orgId: "o1" };
    const day = 24 * 60 * 60 * 1000;
    const t0 = 1_700_000_000_000;

    const store = createIndexedDbStore(() => t0);
    const entry: QueueEntry = {
      id: "e1",
      userId: "u1",
      orgId: "o1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [],
      createdAt: t0,
      updatedAt: t0,
      attempts: 0,
      nextAttemptAt: t0,
      status: "pending",
      lastError: null,
      generation: 1,
    };
    saveQueue(store, id, [entry]);
    writeReadCache(store, id, "dashboard", { students: 42 }, 7 * day, t0);
    await tick();
    expect(records.size).toBeGreaterThan(0);

    // Six days later, mirror evicted, browser restarted: IndexedDB
    // hydration brings the queue and cache back.
    storage.data.clear();
    const restarted = createIndexedDbStore(() => t0 + 6 * day);
    // Hydration is a chain of async IndexedDB callbacks; wait for
    // the condition, not a fixed delay a loaded machine can miss.
    await vi.waitFor(() => expect(loadQueue(restarted, id, t0 + 6 * day)).toHaveLength(1));
    expect(readReadCache(restarted, id, "dashboard", t0 + 6 * day)?.data).toEqual({
      students: 42,
    });
    // Beyond the 8-day cap the copy is refused, never immortal.
    expect(readReadCache(restarted, id, "dashboard", t0 + 9 * day)).toBeNull();
  });

  it("tombstones stop a purge being resurrected by hydration", async () => {
    const records = new Map<string, Record_>();
    const storage = fakeLocalStorage();
    vi.stubGlobal("indexedDB", fakeIndexedDb(records));
    vi.stubGlobal("window", { localStorage: storage, addEventListener: () => {} });
    const store = createIndexedDbStore();
    store.set("madrasti.offline.v1:u1:o1:queue:x", "secret-ish");
    await tick();
    store.remove("madrasti.offline.v1:u1:o1:queue:x");
    await tick();
    const restarted = createIndexedDbStore();
    await tick();
    expect(restarted.get("madrasti.offline.v1:u1:o1:queue:x")).toBeNull();
  });

  it("purge before hydration is not resurrected by hydration", async () => {
    const key = "madrasti.offline.v1:u1:o1:queue:x";
    const records = new Map<string, Record_>([
      [key, { key, value: "previous-user", updatedAt: 1 }],
    ]);
    const storage = fakeLocalStorage();
    vi.stubGlobal("indexedDB", fakeIndexedDb(records));
    vi.stubGlobal("window", { localStorage: storage, addEventListener: () => {} });
    const store = createIndexedDbStore();
    // User switch purge lands before the first IndexedDB read returns.
    store.remove(key);
    await store.whenReady;
    await tick();
    expect(store.get(key)).toBeNull();
    expect(storage.data.has(key)).toBe(false);
  });
});
