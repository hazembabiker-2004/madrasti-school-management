import { describe, expect, test } from "bun:test";

import { createAtomicStorage, type KeyValueStore } from "./secure-storage";

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}

const long = (seed: string) => seed.repeat(5000); // spans several chunks

describe("atomic secure storage", () => {
  test("round-trips a multi-chunk session value", async () => {
    const storage = createAtomicStorage(memoryStore());
    await storage.setItem("session", long("a"));
    expect(await storage.getItem("session")).toBe(long("a"));
    await storage.setItem("session", long("b"));
    expect(await storage.getItem("session")).toBe(long("b"));
  });

  test("a crash before the pointer flip keeps the old value intact", async () => {
    const store = memoryStore();
    const storage = createAtomicStorage(store);
    await storage.setItem("session", long("a"));
    // Fail every write of the next generation's chunks, as a kill or a
    // rejected SecureStore write would mid-update.
    const failing: KeyValueStore = {
      ...store,
      setItem: async (key, value) => {
        if (key.includes(".g") && store.data.get("session.ptr") !== undefined) {
          const pointer = JSON.parse(store.data.get("session.ptr") as string) as { gen: string };
          if (!key.startsWith(`session.g${pointer.gen}.`)) throw new Error("killed");
        }
        await store.setItem(key, value);
      },
    };
    await expect(createAtomicStorage(failing).setItem("session", long("b"))).rejects.toThrow();
    expect(await storage.getItem("session")).toBe(long("a"));
  });

  test("missing or corrupted chunks read as signed out, never garbage", async () => {
    const store = memoryStore();
    const storage = createAtomicStorage(store);
    await storage.setItem("session", long("a"));
    const chunkKey = [...store.data.keys()].find((k) => k.endsWith(".0") && k.includes(".g"));
    store.data.delete(chunkKey as string);
    expect(await storage.getItem("session")).toBeNull();

    await storage.setItem("session", long("a"));
    const key = [...store.data.keys()].find((k) => k.includes(".g")) as string;
    store.data.set(key, "tampered");
    expect(await storage.getItem("session")).toBeNull();
  });

  test("remove commits at the pointer and sweeps chunks", async () => {
    const store = memoryStore();
    const storage = createAtomicStorage(store);
    await storage.setItem("session", long("a"));
    await storage.removeItem("session");
    expect(await storage.getItem("session")).toBeNull();
    expect([...store.data.keys()].filter((k) => k.startsWith("session"))).toEqual([]);
  });

  test("reads the legacy chunk layout once, then replaces it", async () => {
    const store = memoryStore();
    const value = long("z");
    store.data.set("session.n", "3");
    store.data.set("session.0", value.slice(0, 1800));
    store.data.set("session.1", value.slice(1800, 3600));
    store.data.set("session.2", value.slice(3600));
    const storage = createAtomicStorage(store);
    expect(await storage.getItem("session")).toBe(value);
    await storage.setItem("session", long("y"));
    expect(await storage.getItem("session")).toBe(long("y"));
    expect(store.data.has("session.n")).toBe(false);
  });

  test("a torn legacy value reads as null instead of a partial session", async () => {
    const store = memoryStore();
    store.data.set("session.n", "2");
    store.data.set("session.0", "only-half");
    expect(await createAtomicStorage(store).getItem("session")).toBeNull();
  });

  test("concurrent writes on one key serialize to a single whole value", async () => {
    const storage = createAtomicStorage(memoryStore());
    await Promise.all([
      storage.setItem("session", long("a")),
      storage.setItem("session", long("b")),
      storage.setItem("session", long("c")),
    ]);
    expect(await storage.getItem("session")).toBe(long("c"));
  });
});
