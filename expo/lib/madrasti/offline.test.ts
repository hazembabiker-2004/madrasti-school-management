// Strict tests for the offline layer: classification, scoped cache,
// persisted queue, and the runtime store (stale reads, flush).

import type { Mark } from "./logic";
import {
  createOfflineCache,
  isNetworkError,
  NetworkTimeoutError,
  NO_ORG,
  QueueFullError,
  ScopeChangedError,
  utf8Bytes,
  withTimeout,
  type OfflineScope,
} from "./offline-core";
import { backoffMs, createOfflineQueue, DEFAULT_QUEUE_LIMITS } from "./offline-queue";
import * as storeModule from "./offline-store";
import type { KeyValueStore } from "./secure-storage";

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
    getAllKeys: async () => [...data.keys()],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await tick();
  if (!condition()) throw new Error("waitUntil timed out");
}

const scopeA: OfflineScope = { userId: "user-a", orgId: "org-1" };
const scopeB: OfflineScope = { userId: "user-b", orgId: "org-1" };
const scopeA2: OfflineScope = { userId: "user-a", orgId: "org-2" };
const marks = (status: Mark["status"]): Mark[] => [
  { studentId: "student-1", status, minutesLate: "" },
];
const networkError = () => new TypeError("Network request failed");
const serverError = () => ({ code: "42501", message: "permission denied", details: "", hint: "" });

describe("network error classification", () => {
  test("transport failures are offline", () => {
    expect(isNetworkError(new NetworkTimeoutError(1000))).toBe(true);
    expect(isNetworkError(networkError())).toBe(true);
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    // supabase-js shape when fetch itself throws: empty code.
    expect(
      isNetworkError({ message: "TypeError: Network request failed", code: "", details: "" }),
    ).toBe(true);
    expect(isNetworkError({ name: "AuthRetryableFetchError", status: 0 })).toBe(true);
    expect(isNetworkError({ name: "AbortError" })).toBe(true);
    expect(isNetworkError({ status: 503, message: "Service Unavailable" })).toBe(true);
    expect(isNetworkError({ status: 429, message: "Too Many Requests" })).toBe(true);
  });

  test("server answers are never offline, whatever their text", () => {
    expect(isNetworkError(serverError())).toBe(false);
    // A Postgres statement timeout mentions timeout but the DB answered.
    expect(isNetworkError({ code: "57014", message: "canceling statement due to timeout" })).toBe(
      false,
    );
    expect(isNetworkError({ status: 403, message: "Forbidden" })).toBe(false);
    expect(isNetworkError({ status: 400, message: "invalid input" })).toBe(false);
    expect(isNetworkError(new Error("minutes must be between 1 and 600"))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
    expect(isNetworkError("offline")).toBe(false);
    expect(isNetworkError(undefined)).toBe(false);
  });

  test("withTimeout rejects as a network failure, fast work passes", async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
    const hanging = new Promise<never>(() => undefined);
    const err = await withTimeout(hanging, 5).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkTimeoutError);
    expect(isNetworkError(err)).toBe(true);
  });
});

describe("scoped read cache", () => {
  test("round-trips and isolates by user and organization", async () => {
    const cache = createOfflineCache(memoryStore());
    await cache.put(scopeA, "sections", [{ id: "s1" }], 60_000);
    expect((await cache.get(scopeA, "sections"))?.data).toEqual([{ id: "s1" }]);
    // Same org, different user: sealed. Same user, different org: sealed.
    expect(await cache.get(scopeB, "sections")).toBeNull();
    expect(await cache.get(scopeA2, "sections")).toBeNull();
  });

  test("an envelope claiming another scope is never served", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "sections", ["a"], 60_000);
    // Copy user A's raw entry under user B's key (tampering / bug).
    const rawA = [...store.data.entries()].find(([k]) => k.endsWith(".sections"))?.[1];
    const keyB = [...store.data.keys()]
      .find((k) => k.includes("user-a"))
      ?.replace("user-a", "user-b");
    store.data.set(keyB as string, rawA as string);
    expect(await cache.get(scopeB, "sections")).toBeNull();
  });

  test("TTL expiry removes the entry", async () => {
    let now = 1_000_000;
    const cache = createOfflineCache(memoryStore(), undefined, () => now);
    await cache.put(scopeA, "terms", ["t1"], 10_000);
    now += 9_999;
    expect(await cache.get(scopeA, "terms")).not.toBeNull();
    now += 2;
    expect(await cache.get(scopeA, "terms")).toBeNull();
  });

  test("entry-count and per-entry size limits hold", async () => {
    const cache = createOfflineCache(memoryStore(), {
      maxEntries: 3,
      maxBytes: 1_000_000,
      maxEntryBytes: 200,
    });
    for (const name of ["a", "b", "c", "d"]) {
      await cache.put(scopeA, name, [name], 60_000);
    }
    expect(await cache.get(scopeA, "a")).toBeNull(); // oldest evicted
    expect(await cache.get(scopeA, "d")).not.toBeNull();
    expect(await cache.put(scopeA, "huge", "x".repeat(500), 60_000)).toBe(false);
    expect(await cache.get(scopeA, "huge")).toBeNull();
  });

  test("clearUser wipes every org of that user and no one else", async () => {
    const cache = createOfflineCache(memoryStore());
    await cache.put(scopeA, "sections", [1], 60_000);
    await cache.put(scopeA2, "sections", [2], 60_000);
    await cache.put({ userId: "user-a", orgId: NO_ORG }, "context", { ok: true }, 60_000);
    await cache.put(scopeB, "sections", [3], 60_000);
    await cache.clearUser("user-a");
    expect(await cache.get(scopeA, "sections")).toBeNull();
    expect(await cache.get(scopeA2, "sections")).toBeNull();
    expect(await cache.get({ userId: "user-a", orgId: NO_ORG }, "context")).toBeNull();
    expect((await cache.get(scopeB, "sections"))?.data).toEqual([3]);
  });

  test("corrupt entries read as absent, never as garbage", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "sections", [1], 60_000);
    const key = [...store.data.keys()].find((k) => k.endsWith(".sections")) as string;
    store.data.set(key, "{not json");
    expect(await cache.get(scopeA, "sections")).toBeNull();
  });
});

describe("persisted write queue", () => {
  test("persists across instances and flushes FIFO", async () => {
    const store = memoryStore();
    const queue = createOfflineQueue(store, scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    await queue.enqueue({ kind: "markAllRead" });
    // A fresh instance (app restart) sees the same durable queue.
    const restarted = createOfflineQueue(store, scopeA);
    expect(await restarted.counts()).toEqual({ pending: 3, failed: 0, conflict: 0, corrupt: 0 });
    const sent: string[] = [];
    const summary = await restarted.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["saveRegister", "closeRegister", "markAllRead"]);
    expect(summary).toEqual({
      sent: 3,
      conflicted: 0,
      stoppedOffline: false,
      stoppedScopeChange: false,
      remaining: 0,
    });
    expect(await restarted.list()).toEqual([]);
  });

  test("attendance saves coalesce to the newest marks, position kept", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    const again = await queue.enqueue({
      kind: "saveRegister",
      sessionId: "sess-1",
      marks: marks("absent"),
    });
    expect(again.coalesced).toBe(true);
    const ops = await queue.list();
    expect(ops.map((op) => op.payload.kind)).toEqual(["saveRegister", "closeRegister"]);
    const save = ops[0]?.payload;
    expect(save?.kind === "saveRegister" && save.marks[0]?.status).toBe("absent");
  });

  test("notification state merges field-wise; mark-all dedupes", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n1",
      read: true,
      archived: null,
    });
    await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n1",
      read: null,
      archived: true,
    });
    await queue.enqueue({ kind: "markAllRead" });
    await queue.enqueue({ kind: "markAllRead" });
    const ops = await queue.list();
    expect(ops).toHaveLength(2);
    expect(ops[0]?.payload).toEqual({
      kind: "setNotificationState",
      notificationId: "n1",
      read: true,
      archived: true,
    });
  });

  test("transport failure backs off, then succeeds when connection returns", async () => {
    let now = 5_000_000;
    const queue = createOfflineQueue(memoryStore(), scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("late") });
    const down = await queue.flush(async () => {
      throw networkError();
    });
    expect(down.stoppedOffline).toBe(true);
    const [op] = await queue.list();
    expect(op?.attempts).toBe(1);
    expect(op?.nextAttemptAt).toBe(now + backoffMs(1));
    expect(op?.status).toBe("pending");
    // Not due yet: a flush sends nothing.
    let calls = 0;
    await queue.flush(async () => {
      calls += 1;
    });
    expect(calls).toBe(0);
    // Connection returns after the backoff window.
    now += backoffMs(1) + 1;
    const up = await queue.flush(async () => {
      calls += 1;
    });
    expect(calls).toBe(1);
    expect(up.sent).toBe(1);
    expect(await queue.list()).toEqual([]);
  });

  test("backoff grows exponentially and caps", () => {
    expect(backoffMs(1)).toBe(15_000);
    expect(backoffMs(2)).toBe(30_000);
    expect(backoffMs(3)).toBe(60_000);
    expect(backoffMs(20)).toBe(DEFAULT_QUEUE_LIMITS.backoffCapMs);
  });

  test("exhausted retries rest as failed — kept, visible, revivable", async () => {
    let now = 9_000_000;
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxAttempts: 2 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits, () => now);
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    const fail = async () => {
      throw networkError();
    };
    await queue.flush(fail);
    now += backoffMs(1, limits) + 1;
    await queue.flush(fail);
    expect(await queue.counts()).toEqual({ pending: 0, failed: 1, conflict: 0, corrupt: 0 });
    // Rested ops are not retried automatically and never deleted.
    let calls = 0;
    await queue.flush(async () => {
      calls += 1;
    });
    expect(calls).toBe(0);
    expect(await queue.list()).toHaveLength(1);
    // Explicit retry revives; explicit discard removes.
    expect(await queue.retryRested()).toBe(1);
    expect(await queue.counts()).toEqual({ pending: 1, failed: 0, conflict: 0, corrupt: 0 });
    await queue.flush(fail);
    now += backoffMs(1, limits) + 1;
    await queue.flush(fail);
    expect(await queue.discardRested()).toBe(1);
    expect(await queue.list()).toEqual([]);
  });

  test("server rejection rests as conflict and does not block the queue", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({
      kind: "saveRegister",
      sessionId: "closed-sess",
      marks: marks("present"),
    });
    await queue.enqueue({ kind: "markAllRead" });
    const sent: string[] = [];
    const summary = await queue.flush(async (op) => {
      if (op.payload.kind === "saveRegister") throw serverError();
      sent.push(op.payload.kind);
    });
    expect(summary.conflicted).toBe(1);
    expect(sent).toEqual(["markAllRead"]); // later op still sent
    const [rested] = await queue.list();
    expect(rested?.status).toBe("conflict");
    expect(rested?.lastError).toContain("42501");
    // No automatic retry of a rejected write, ever.
    let calls = 0;
    await queue.flush(async () => {
      calls += 1;
    });
    expect(calls).toBe(0);
  });

  test("a full queue throws instead of dropping an operation", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxOps: 2 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await queue.enqueue({ kind: "saveRegister", sessionId: "s1", marks: marks("present") });
    await queue.enqueue({ kind: "saveRegister", sessionId: "s2", marks: marks("present") });
    await expect(queue.enqueue({ kind: "markAllRead" })).rejects.toBeInstanceOf(QueueFullError);
    // Coalescing into an existing op still works when full.
    const merged = await queue.enqueue({
      kind: "saveRegister",
      sessionId: "s1",
      marks: marks("absent"),
    });
    expect(merged.coalesced).toBe(true);
  });

  test("another user/org queue is empty and foreign ops never execute", async () => {
    const store = memoryStore();
    const queueA = createOfflineQueue(store, scopeA);
    await queueA.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    expect(await createOfflineQueue(store, scopeB).list()).toEqual([]);
    expect(await createOfflineQueue(store, scopeA2).list()).toEqual([]);
    // Even if A's raw queue bytes land under B's key, scope checks refuse.
    const rawA = [...store.data.entries()].find(([k]) => k.includes(".queue."))?.[1];
    const keyB = [...store.data.keys()]
      .find((k) => k.includes(".queue."))
      ?.replace("user-a", "user-b");
    store.data.set(keyB as string, rawA as string);
    const queueB = createOfflineQueue(store, scopeB);
    expect(await queueB.list()).toEqual([]);
    let calls = 0;
    await queueB.flush(async () => {
      calls += 1;
    });
    expect(calls).toBe(0);
    // User A's own queue is untouched by all of this.
    expect(await queueA.list()).toHaveLength(1);
  });
});

describe("runtime store: stale reads and queue-on-failure", () => {
  test("offline reads serve cache stale; server errors are not masked", async () => {
    const backing = memoryStore();
    storeModule.initOfflineStore(backing);
    storeModule.setOfflineScope(scopeA);
    const fresh = await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: async () => ["online"],
    });
    expect(fresh).toMatchObject({ data: ["online"], stale: false });

    storeModule.noteNetworkFailure();
    expect(storeModule.getOfflineState().connectivity).toBe("offline");
    let loadCalls = 0;
    const stale = await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: async () => {
        loadCalls += 1;
        return ["should-not-load"];
      },
    });
    expect(stale.data).toEqual(["online"]);
    expect(stale.stale).toBe(true);
    expect(loadCalls).toBe(0); // known offline: cache first, no timeout wait
    expect(storeModule.getOfflineState().servingStale).toBe(true);

    // Back online, a server answer throws instead of serving cache.
    storeModule.noteNetworkSuccess();
    await expect(
      storeModule.cachedReadMeta({
        scope: scopeA,
        name: "sections",
        ttlMs: 60_000,
        load: async () => {
          throw serverError();
        },
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  test("writes queue on transport failure and flush when back", async () => {
    const sent: string[] = [];
    storeModule.registerOfflineExecutor(async (op) => {
      sent.push(op.payload.kind);
    });
    storeModule.setOfflineScope(scopeA);
    await storeModule.flushOfflineQueue();

    const failed = await storeModule.writeOrQueue(
      { kind: "saveRegister", sessionId: "sess-9", marks: marks("present") },
      async () => {
        throw networkError();
      },
    );
    expect(failed.queued).toBe(true);
    expect(storeModule.getOfflineState()).toMatchObject({ connectivity: "offline", pending: 1 });

    // Known offline: queues without attempting the send.
    let sendCalls = 0;
    const queuedClose = await storeModule.writeOrQueue(
      { kind: "closeRegister", sessionId: "sess-9" },
      async () => {
        sendCalls += 1;
      },
    );
    expect(queuedClose.queued).toBe(true);
    expect(sendCalls).toBe(0);
    expect(storeModule.getOfflineState().pending).toBe(2);

    // A server rejection is thrown, never queued.
    storeModule.noteNetworkSuccess();
    await expect(
      storeModule.writeOrQueue({ kind: "markAllRead" }, async () => {
        throw serverError();
      }),
    ).rejects.toMatchObject({ code: "42501" });

    // Connection back: FIFO replay drains the queue.
    await storeModule.flushOfflineQueue();
    expect(sent).toEqual(["saveRegister", "closeRegister"]);
    expect(storeModule.getOfflineState()).toMatchObject({ connectivity: "online", pending: 0 });
  });

  test("sign-out wipe removes cached reads for the user", async () => {
    storeModule.setOfflineScope(scopeA);
    await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "terms",
      ttlMs: 60_000,
      load: async () => ["term-1"],
    });
    await storeModule.clearOfflineCacheForUser("user-a");
    storeModule.noteNetworkFailure();
    await expect(
      storeModule.cachedReadMeta({
        scope: scopeA,
        name: "terms",
        ttlMs: 60_000,
        load: async () => {
          throw networkError();
        },
      }),
    ).rejects.toBeInstanceOf(TypeError);
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });
});

// ---------------------------------------------------------- wave318 fixes
// Regression tests for the independent retest defects (Expo side):
// 1 scope switch mid-flush, 4 cache poisoning/revival, 5 close behind a
// rested save, 6 silent corrupt deletion, 7 error classification,
// 8 weak shape validation, 9 sign-out wipe with corrupt index,
// 10 enqueue waiting on flush, 11 partial-full save+close,
// 12 notification coalesce across mark-all, 13 wrong-org writes,
// 14 byte-accurate limits, 15 stale indicators, 20 backoff head,
// 21 key-segment collisions.

describe("wave318: scope switch mid-flush (defect 1)", () => {
  test("flush stops before the next operation when the scope changes", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    await queue.enqueue({ kind: "markAllRead" });
    let current = true;
    const sent: string[] = [];
    const summary = await queue.flush(
      async (op) => {
        sent.push(op.payload.kind);
        current = false; // user switches during the first send
      },
      () => current,
    );
    expect(sent).toEqual(["saveRegister"]);
    expect(summary.stoppedScopeChange).toBe(true);
    const [left] = await queue.list();
    expect(left?.payload.kind).toBe("markAllRead");
    expect(left?.status).toBe("pending");
    expect(left?.attempts).toBe(0);
  });

  test("executor scope assertion leaves the operation untouched, new scope flushes at once", async () => {
    storeModule.initOfflineStore(memoryStore());
    const gate = deferred<void>();
    const sent: string[] = [];
    storeModule.registerOfflineExecutor(async (op) => {
      const owner = { userId: op.userId, orgId: op.orgId };
      storeModule.assertOfflineScope(owner);
      if (op.userId === "user-a") await gate.promise;
      sent.push(`${op.userId}:${op.payload.kind}`);
      storeModule.assertOfflineScope(owner);
    });
    storeModule.setOfflineScope(scopeA);
    storeModule.noteNetworkFailure();
    await storeModule.writeOrQueue(
      { kind: "saveRegister", sessionId: "sess-a", marks: marks("present") },
      async () => 0,
    );
    await storeModule.writeOrQueue({ kind: "markAllRead" }, async () => 0);
    storeModule.noteNetworkSuccess(); // triggers A's flush, blocks in executor
    await tick();
    // Switch to B mid-flush: B's own queue must flush without waiting
    // for A's blocked flush or the periodic timer.
    storeModule.setOfflineScope(scopeB);
    await tick();
    const queuedB = await storeModule.writeOrQueue({ kind: "markAllRead" }, async () => {
      throw networkError();
    });
    expect(queuedB.queued).toBe(true);
    await storeModule.flushOfflineQueue();
    expect(sent).toEqual(["user-b:markAllRead"]);
    // Release A: its first op was dispatched under A (valid then) but
    // the scope moved before it completed, so it is not counted as
    // sent, A's mark-all never runs under B, and the save replays
    // idempotently when A returns.
    gate.resolve();
    await waitUntil(() => sent.length === 2);
    expect(sent).toEqual(["user-b:markAllRead", "user-a:saveRegister"]);
    storeModule.setOfflineScope(scopeA);
    await tick();
    await storeModule.flushOfflineQueue();
    expect(sent).toEqual([
      "user-b:markAllRead",
      "user-a:saveRegister",
      "user-a:saveRegister",
      "user-a:markAllRead",
    ]);
    expect(storeModule.getOfflineState().pending).toBe(0);
    storeModule.setOfflineScope(null);
  });
});

describe("wave318: cache poisoning and revival (defect 4)", () => {
  test("a read resolving after a user switch is not cached under the old user", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(scopeA);
    const gate = deferred<string[]>();
    const read = storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: () => gate.promise,
    });
    storeModule.setOfflineScope(scopeB);
    gate.resolve(["user-b-data"]);
    await read;
    // Back as A, offline: the poisoned entry must not exist.
    storeModule.setOfflineScope(scopeA);
    storeModule.noteNetworkFailure();
    await expect(
      storeModule.cachedReadMeta({
        scope: scopeA,
        name: "sections",
        ttlMs: 60_000,
        load: async () => {
          throw networkError();
        },
      }),
    ).rejects.toBeInstanceOf(TypeError);
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });

  test("payload identity validation rejects another user's context", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(scopeA);
    await expect(
      storeModule.cachedReadMeta({
        scope: scopeA,
        name: "context",
        ttlMs: 60_000,
        load: async () => ({ user_id: "user-b" }),
        validate: (ctx) => ctx.user_id === "user-a",
      }),
    ).rejects.toBeInstanceOf(ScopeChangedError);
    storeModule.noteNetworkFailure();
    await expect(
      storeModule.cachedReadMeta({
        scope: scopeA,
        name: "context",
        ttlMs: 60_000,
        load: async () => {
          throw networkError();
        },
      }),
    ).rejects.toBeInstanceOf(TypeError);
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });

  test("a clear is not undone by a late read or a late patch", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(scopeA);
    await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "register:s1:2026-12-25",
      ttlMs: 60_000,
      load: async () => ({ session: { status: "open" } }),
    });
    const gate = deferred<string[]>();
    const lateRead = storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: () => gate.promise,
    });
    await storeModule.clearOfflineCacheForUser("user-a");
    storeModule.setOfflineScope(null);
    gate.resolve(["revived"]);
    await lateRead;
    // Patch after the wipe must not recreate the register cache.
    await storeModule.updateCachedValue(scopeA, "register:s1:2026-12-25", 60_000, () => ({
      session: { status: "closed" },
    }));
    storeModule.setOfflineScope(scopeA);
    storeModule.noteNetworkFailure();
    for (const name of ["sections", "register:s1:2026-12-25"]) {
      await expect(
        storeModule.cachedReadMeta({
          scope: scopeA,
          name,
          ttlMs: 60_000,
          load: async () => {
            throw networkError();
          },
        }),
      ).rejects.toBeInstanceOf(TypeError);
    }
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });
});

describe("wave318: close behind a rested save (defect 5)", () => {
  test("conflicted save blocks the close until explicitly discarded", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-2" });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      if (op.payload.kind === "saveRegister") throw serverError();
      sent.push(`${op.payload.kind}:${"sessionId" in op.payload ? op.payload.sessionId : ""}`);
    });
    // sess-1 close blocked; unrelated sess-2 close still sent.
    expect(sent).toEqual(["closeRegister:sess-2"]);
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["closeRegister:sess-2"]);
    expect(await queue.discardRested()).toBe(1);
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["closeRegister:sess-2", "closeRegister"]);
  });

  test("failed save blocks the close; explicit retry sends save then close", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxAttempts: 1 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("absent") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    await queue.flush(async () => {
      throw networkError();
    });
    expect(await queue.counts()).toMatchObject({ pending: 1, failed: 1 });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual([]); // close still blocked behind the failed save
    await queue.retryRested();
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["saveRegister", "closeRegister"]);
  });
});

describe("wave318: corrupt data is quarantined, never silently deleted (defects 6, 8)", () => {
  test("corrupt queue JSON is preserved and counted; enqueue does not overwrite it", async () => {
    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    store.data.set(key, "{broken json");
    const queue = createOfflineQueue(store, scopeA);
    expect(await queue.counts()).toMatchObject({ pending: 0, corrupt: 1 });
    await queue.enqueue({ kind: "markAllRead" });
    expect(store.data.get(`${key}.corrupt`)).toContain("broken json");
    expect(await queue.counts()).toMatchObject({ pending: 1, corrupt: 1 });
    expect(await queue.discardCorrupt()).toBe(1);
    expect(await queue.counts()).toMatchObject({ pending: 1, corrupt: 0 });
  });

  test("unknown kinds and malformed operations are quarantined, never executed", async () => {
    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    const base = {
      userId: "user-a",
      orgId: "org-1",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
      nextAttemptAt: 0,
      status: "pending",
      lastError: null,
    };
    store.data.set(
      key,
      JSON.stringify([
        { ...base, id: "evil", payload: { kind: "evilKind" } },
        { ...base, id: "bad-marks", payload: { kind: "saveRegister", sessionId: "s", marks: "x" } },
        { ...base, id: "bad-status", status: "weird", payload: { kind: "markAllRead" } },
        { ...base, id: "bad-attempts", attempts: "x", payload: { kind: "markAllRead" } },
        { ...base, id: "good", payload: { kind: "markAllRead" } },
      ]),
    );
    const queue = createOfflineQueue(store, scopeA);
    expect(await queue.counts()).toMatchObject({ pending: 1, corrupt: 4 });
    const sent: string[] = [];
    const summary = await queue.flush(async (op) => {
      sent.push(op.id);
    });
    expect(sent).toEqual(["good"]);
    expect(summary.sent).toBe(1);
  });

  test("corrupt cache entry is quarantined instead of overwritten silently", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "sections", [1], 60_000);
    const key = [...store.data.keys()].find((k) => k.endsWith(".sections")) as string;
    store.data.set(key, "{not json");
    expect(await cache.get(scopeA, "sections")).toBeNull();
    expect(store.data.get(`${key}.corrupt`)).toBe("{not json");
  });
});

describe("wave318: error classification (defect 7)", () => {
  test("server code is decisive over status, name, and message", () => {
    expect(isNetworkError({ code: "PGRST301", status: 503 })).toBe(false);
    expect(isNetworkError({ name: "AbortError", code: "PGRST301" })).toBe(false);
    expect(isNetworkError({ code: "42501", message: "Failed to fetch" })).toBe(false);
    expect(isNetworkError({ code: "ECONNRESET", message: "socket hang up" })).toBe(true);
  });

  test("only gateway statuses are transport; 500/501 are server answers", () => {
    expect(isNetworkError({ status: 500 })).toBe(false);
    expect(isNetworkError({ status: 501 })).toBe(false);
    expect(isNetworkError({ status: 502 })).toBe(true);
    expect(isNetworkError({ status: 503 })).toBe(true);
    expect(isNetworkError({ status: 504 })).toBe(true);
    expect(isNetworkError(new TypeError("x is not a function"))).toBe(false);
  });
});

describe("wave318: sign-out wipe and envelope sanity (defect 9)", () => {
  test("clearUser removes every org even with corrupt index and orgs list", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "invoices", [1], 60_000);
    await cache.put(scopeA2, "invoices", [2], 60_000);
    await cache.put(scopeB, "invoices", [3], 60_000);
    for (const key of [...store.data.keys()]) {
      if (key.includes("user-a") && (key.endsWith(".__index") || key.endsWith(".__orgs"))) {
        store.data.set(key, "{corrupt");
      }
    }
    await cache.clearUser("user-a");
    expect([...store.data.keys()].filter((k) => k.includes("user-a"))).toEqual([]);
    expect((await cache.get(scopeB, "invoices"))?.data).toEqual([3]);
  });

  test("forged far-future expiry is never served", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "sections", ["x"], 60_000);
    const key = [...store.data.keys()].find((k) => k.endsWith(".sections")) as string;
    const envelope = JSON.parse(store.data.get(key) as string) as { expiresAt: number };
    envelope.expiresAt += 10 * 365 * 24 * 60 * 60 * 1000;
    store.data.set(key, JSON.stringify(envelope));
    expect(await cache.get(scopeA, "sections")).toBeNull();
    expect(store.data.has(`${key}.corrupt`)).toBe(true);
  });
});

describe("wave318: enqueue never waits for flush (defect 10)", () => {
  test("enqueue and counts complete while an operation is being sent", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    const gate = deferred<void>();
    const flushing = queue.flush(async () => {
      await gate.promise;
    });
    await tick();
    const enqueued = await Promise.race([
      queue.enqueue({ kind: "markAllRead" }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("enqueue blocked")), 1000)),
    ]);
    expect(enqueued).toMatchObject({ coalesced: false });
    expect(await queue.counts()).toMatchObject({ pending: 2 });
    gate.resolve();
    const summary = await flushing;
    expect(summary.sent).toBe(2);
  });

  test("a save during its twin's send is a new operation, sent before the close", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    const gate = deferred<void>();
    const sent: string[] = [];
    let first = true;
    const flushing = queue.flush(async (op) => {
      if (first) {
        first = false;
        await gate.promise;
      }
      sent.push(
        op.payload.kind === "saveRegister"
          ? `save:${op.payload.marks[0]?.status}`
          : op.payload.kind,
      );
    });
    await tick();
    const again = await queue.enqueue({
      kind: "saveRegister",
      sessionId: "sess-1",
      marks: marks("absent"),
    });
    expect(again.coalesced).toBe(false); // never merged into the in-flight op
    gate.resolve();
    await flushing;
    expect(sent).toEqual(["save:present", "save:absent", "closeRegister"]);
    expect(await queue.list()).toEqual([]);
  });
});

describe("wave318: atomic save+close at capacity (defect 11)", () => {
  test("enqueueMany is all-or-nothing when the batch does not fit", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxOps: 2 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await queue.enqueue({ kind: "markAllRead" });
    await expect(
      queue.enqueueMany([
        { kind: "saveRegister", sessionId: "sess-1", marks: marks("present") },
        { kind: "closeRegister", sessionId: "sess-1" },
      ]),
    ).rejects.toBeInstanceOf(QueueFullError);
    const ops = await queue.list();
    expect(ops.map((op) => op.payload.kind)).toEqual(["markAllRead"]);
  });

  test("enqueueMany fits when the save coalesces", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxOps: 2 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    const results = await queue.enqueueMany([
      { kind: "saveRegister", sessionId: "sess-1", marks: marks("absent") },
      { kind: "closeRegister", sessionId: "sess-1" },
    ]);
    expect(results.map((r) => r.coalesced)).toEqual([true, false]);
    expect(await queue.list()).toHaveLength(2);
  });
});

describe("wave318: notification coalesce never crosses mark-all (defect 12)", () => {
  test("set, mark-all, set replays in the user's order", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n1",
      read: true,
      archived: null,
    });
    await queue.enqueue({ kind: "markAllRead" });
    const last = await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n1",
      read: false,
      archived: null,
    });
    expect(last.coalesced).toBe(false);
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(
        op.payload.kind === "setNotificationState"
          ? `set:${String(op.payload.read)}`
          : op.payload.kind,
      );
    });
    expect(sent).toEqual(["set:true", "markAllRead", "set:false"]);
  });

  test("mark-all, set, mark-all replays in the user's order", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "markAllRead" });
    await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n1",
      read: false,
      archived: null,
    });
    const last = await queue.enqueue({ kind: "markAllRead" });
    expect(last.coalesced).toBe(false);
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["markAllRead", "setNotificationState", "markAllRead"]);
  });
});

describe("wave318: wrong-organization writes refused (defect 13)", () => {
  test("writeOrQueue with a stale expected scope sends and queues nothing", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(scopeA2);
    let sendCalls = 0;
    await expect(
      storeModule.writeOrQueue(
        { kind: "saveRegister", sessionId: "sess-old-org", marks: marks("present") },
        async () => {
          sendCalls += 1;
        },
        scopeA,
      ),
    ).rejects.toBeInstanceOf(ScopeChangedError);
    expect(sendCalls).toBe(0);
    expect(storeModule.getOfflineState().pending).toBe(0);
    storeModule.setOfflineScope(null);
  });
});

describe("wave318: byte-accurate limits (defect 14)", () => {
  test("utf8Bytes counts Arabic as two bytes", () => {
    expect(utf8Bytes("abc")).toBe(3);
    expect(utf8Bytes("حضور")).toBe(8);
    expect(utf8Bytes("😀")).toBe(4);
  });

  test("cache entry limit is bytes, not characters", async () => {
    const cache = createOfflineCache(memoryStore(), {
      maxEntries: 60,
      maxBytes: 4_000_000,
      maxEntryBytes: 600,
    });
    // 400 Arabic characters = 800 UTF-8 bytes, over the 600-byte limit.
    expect(await cache.put(scopeA, "big", "ح".repeat(400), 60_000)).toBe(false);
    expect(await cache.put(scopeA, "small", "ح".repeat(100), 60_000)).toBe(true);
  });

  test("queue byte limit refuses oversized operations", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxBytes: 500 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await expect(
      queue.enqueue({
        kind: "saveRegister",
        sessionId: "sess-1",
        marks: [{ studentId: "ح".repeat(400), status: "present", minutesLate: "" }],
      }),
    ).rejects.toBeInstanceOf(QueueFullError);
    expect(await queue.list()).toEqual([]);
  });

  test("global cache cap evicts the oldest entry across scopes", async () => {
    const cache = createOfflineCache(memoryStore(), {
      maxEntries: 60,
      maxBytes: 4_000_000,
      maxEntryBytes: 100_000,
      globalMaxBytes: 400,
    });
    await cache.put(scopeA, "a", "x".repeat(150), 60_000);
    await cache.put(scopeB, "b", "y".repeat(150), 60_000);
    expect(await cache.get(scopeA, "a")).toBeNull();
    expect(await cache.get(scopeB, "b")).not.toBeNull();
  });
});

describe("wave318: indicators and ordering refinements (defects 15, 20, 21)", () => {
  test("stale indicator does not leak across an organization switch", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(scopeA);
    await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: async () => ["a"],
    });
    storeModule.noteNetworkFailure();
    const stale = await storeModule.cachedReadMeta({
      scope: scopeA,
      name: "sections",
      ttlMs: 60_000,
      load: async () => ["unreachable"],
    });
    expect(stale.stale).toBe(true);
    expect(storeModule.getOfflineState().servingStale).toBe(true);
    storeModule.setOfflineScope(scopeA2);
    expect(storeModule.getOfflineState().servingStale).toBe(false);
    expect(storeModule.getOfflineState().staleSince).toBeNull();
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });

  test("a backing-off save does not block an unrelated mark-all", async () => {
    let now = 20_000_000;
    const queue = createOfflineQueue(memoryStore(), scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("late") });
    await queue.flush(async () => {
      throw networkError();
    });
    await queue.enqueue({ kind: "markAllRead" });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["markAllRead"]);
    now += backoffMs(1) + 1;
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["markAllRead", "saveRegister"]);
  });

  test("dotted scope segments and reserved names cannot collide", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    const dotted1: OfflineScope = { userId: "a.b", orgId: "c" };
    const dotted2: OfflineScope = { userId: "a", orgId: "b.c" };
    await cache.put(dotted1, "sections", [1], 60_000);
    await cache.put(dotted2, "sections", [2], 60_000);
    expect((await cache.get(dotted1, "sections"))?.data).toEqual([1]);
    expect((await cache.get(dotted2, "sections"))?.data).toEqual([2]);
    const reserved: OfflineScope = { userId: "user-a", orgId: "__orgs" };
    await cache.put(reserved, "__index", [3], 60_000);
    expect((await cache.get(reserved, "__index"))?.data).toEqual([3]);
    await cache.clearUser("a.b");
    expect(await cache.get(dotted1, "sections")).toBeNull();
    expect((await cache.get(dotted2, "sections"))?.data).toEqual([2]);
  });
});

describe("wave318 R2: a newer save supersedes an older failed save", () => {
  test("v1 exhausts while v2 and its close queue: v2 and close proceed, old marks never resent", async () => {
    const limits = { ...DEFAULT_QUEUE_LIMITS, maxAttempts: 1 };
    const queue = createOfflineQueue(memoryStore(), scopeA, limits);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    const gate = deferred<void>();
    const flushing = queue.flush(async () => {
      await gate.promise;
      throw networkError();
    });
    await tick();
    // Newer intent arrives while v1 is being sent.
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("absent") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    gate.resolve();
    const summary = await flushing;
    expect(summary.stoppedOffline).toBe(true);
    // v1 did not rest as failed blocking v2: it was superseded.
    expect(await queue.counts()).toEqual({ pending: 2, failed: 0, conflict: 0, corrupt: 0 });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(
        op.payload.kind === "saveRegister"
          ? `save:${op.payload.marks[0]?.status}`
          : op.payload.kind,
      );
    });
    expect(sent).toEqual(["save:absent", "closeRegister"]);
    expect(await queue.list()).toEqual([]);
  });

  test("persisted failed/conflict save behind a newer pending save is pruned, retry cannot resend it", async () => {
    for (const status of ["failed", "conflict"] as const) {
      const store = memoryStore();
      const key = "madrasti.offline.v1.queue.user-a.org-1";
      const base = {
        userId: "user-a",
        orgId: "org-1",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        attempts: 1,
        nextAttemptAt: 0,
        lastError: "boom",
      };
      store.data.set(
        key,
        JSON.stringify([
          {
            ...base,
            id: "old",
            status,
            payload: { kind: "saveRegister", sessionId: "sess-1", marks: marks("present") },
          },
          {
            ...base,
            id: "new",
            status: "pending",
            attempts: 0,
            lastError: null,
            payload: { kind: "saveRegister", sessionId: "sess-1", marks: marks("absent") },
          },
          {
            ...base,
            id: "close",
            status: "pending",
            attempts: 0,
            lastError: null,
            payload: { kind: "closeRegister", sessionId: "sess-1" },
          },
        ]),
      );
      const queue = createOfflineQueue(store, scopeA);
      expect((await queue.list()).map((op) => op.id)).toEqual(["new", "close"]);
      expect(await queue.retryRested()).toBe(0);
      const sent: string[] = [];
      await queue.flush(async (op) => {
        sent.push(
          op.payload.kind === "saveRegister"
            ? `save:${op.payload.marks[0]?.status}`
            : op.payload.kind,
        );
      });
      expect(sent).toEqual(["save:absent", "closeRegister"]);
    }
  });
});

describe("wave318 R3: nextAttemptAt/attempts sanity bounds and pending retry path", () => {
  test("forged far-future nextAttemptAt and huge attempts are quarantined, never executed", async () => {
    const now = 1_800_000_000_000;
    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    const base = {
      userId: "user-a",
      orgId: "org-1",
      createdAt: now,
      updatedAt: now,
      attempts: 0,
      nextAttemptAt: now,
      status: "pending",
      lastError: null,
    };
    store.data.set(
      key,
      JSON.stringify([
        {
          ...base,
          id: "far-future",
          nextAttemptAt: now + 100 * 365 * 24 * 60 * 60 * 1000,
          payload: { kind: "saveRegister", sessionId: "sess-1", marks: marks("present") },
        },
        { ...base, id: "huge-attempts", attempts: 9999, payload: { kind: "markAllRead" } },
        // Boundary values a legitimate queue can hold stay valid: a
        // retry a day ahead, and a failed op at the attempt budget.
        {
          ...base,
          id: "day-ahead",
          nextAttemptAt: now + 24 * 60 * 60 * 1000,
          payload: { kind: "closeRegister", sessionId: "sess-3" },
        },
        {
          ...base,
          id: "at-budget",
          status: "failed",
          attempts: DEFAULT_QUEUE_LIMITS.maxAttempts,
          payload: { kind: "closeRegister", sessionId: "sess-2" },
        },
        { ...base, id: "good", payload: { kind: "markAllRead" } },
      ]),
    );
    const queue = createOfflineQueue(store, scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    expect(await queue.counts()).toEqual({ pending: 2, failed: 1, conflict: 0, corrupt: 2 });
    expect(store.data.get(`${key}.corrupt`)).toContain("far-future");
    expect(store.data.get(`${key}.corrupt`)).toContain("huge-attempts");
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.id);
    });
    expect(sent).toEqual(["good"]); // day-ahead not due, forged never sent
  });

  test("retryPending makes a backing-off operation due now", async () => {
    let now = 30_000_000;
    const queue = createOfflineQueue(memoryStore(), scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("late") });
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    await queue.flush(async () => {
      throw networkError();
    });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual([]); // save backing off, close blocked behind it
    expect(await queue.retryPending()).toBe(1);
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["saveRegister", "closeRegister"]);
    now += 1;
    expect(await queue.retryPending()).toBe(0);
  });

  test("banner retry path (retryOfflinePending) flushes a backing-off queue", async () => {
    storeModule.initOfflineStore(memoryStore());
    let attempts = 0;
    storeModule.registerOfflineExecutor(async () => {
      attempts += 1;
      if (attempts === 1) throw networkError();
    });
    storeModule.setOfflineScope(scopeA);
    await tick();
    await storeModule.enqueueOfflineBatch(
      [{ kind: "saveRegister", sessionId: "sess-r3", marks: marks("present") }],
      scopeA,
    );
    await storeModule.flushOfflineQueue();
    expect(attempts).toBe(1);
    await storeModule.flushOfflineQueue();
    expect(attempts).toBe(1); // backing off: not due
    await storeModule.retryOfflinePending();
    expect(attempts).toBe(2);
    expect(storeModule.getOfflineState().pending).toBe(0);
    storeModule.setOfflineScope(null);
    storeModule.noteNetworkSuccess();
  });
});

describe("wave318 R4: no duplicate close across a save", () => {
  test("close, save, close coalesces to one close sent after the save", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("present") });
    const again = await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    expect(again.coalesced).toBe(true);
    expect((await queue.list()).map((op) => op.payload.kind)).toEqual([
      "closeRegister",
      "saveRegister",
    ]);
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["saveRegister", "closeRegister"]);
    expect(await queue.list()).toEqual([]);
  });

  test("persisted duplicate closes across a save collapse to one on load", async () => {
    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    const base = {
      userId: "user-a",
      orgId: "org-1",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
      nextAttemptAt: 0,
      status: "pending",
      lastError: null,
    };
    store.data.set(
      key,
      JSON.stringify([
        { ...base, id: "close-1", payload: { kind: "closeRegister", sessionId: "sess-1" } },
        {
          ...base,
          id: "save",
          payload: { kind: "saveRegister", sessionId: "sess-1", marks: marks("present") },
        },
        { ...base, id: "close-2", payload: { kind: "closeRegister", sessionId: "sess-1" } },
      ]),
    );
    const queue = createOfflineQueue(store, scopeA);
    expect((await queue.list()).map((op) => op.id)).toEqual(["close-1", "save"]);
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual(["saveRegister", "closeRegister"]);
  });

  test("a close queued during its twin's send, behind a newer save, is still sent", async () => {
    const queue = createOfflineQueue(memoryStore(), scopeA);
    await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    const gate = deferred<void>();
    const sent: string[] = [];
    let first = true;
    const flushing = queue.flush(async (op) => {
      if (first) {
        first = false;
        await gate.promise;
      }
      sent.push(op.payload.kind);
    });
    await tick();
    await queue.enqueue({ kind: "saveRegister", sessionId: "sess-1", marks: marks("absent") });
    const again = await queue.enqueue({ kind: "closeRegister", sessionId: "sess-1" });
    expect(again.coalesced).toBe(false); // twin is being sent; this close covers the new save
    gate.resolve();
    await flushing;
    expect(sent).toEqual(["closeRegister", "saveRegister", "closeRegister"]);
    expect(await queue.list()).toEqual([]);
  });
});

describe("wave324: queue expiry, mark-all cutoff, removed-org purge", () => {
  test("pending intent older than the replay window rests failed, never auto-replays", async () => {
    let now = 1_800_000_000_000;
    const queue = createOfflineQueue(memoryStore(), scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    await queue.enqueue({ kind: "markAllRead" });
    now += 8 * 24 * 60 * 60 * 1000;
    expect(await queue.counts()).toMatchObject({ pending: 0, failed: 1 });
    const sent: string[] = [];
    await queue.flush(async (op) => {
      sent.push(op.payload.kind);
    });
    expect(sent).toEqual([]);
    const [op] = await queue.list();
    expect(op?.status).toBe("failed");
    expect(op?.lastError).toContain("expired");
    // Explicit retry is fresh authorization and restarts the window.
    expect(await queue.retryRested()).toBe(1);
    expect(await queue.counts()).toMatchObject({ pending: 1, failed: 0 });
    await queue.flush(async (entry) => {
      sent.push(entry.payload.kind);
    });
    expect(sent).toEqual(["markAllRead"]);
  });

  test("markAllRead carries its action cutoff; legacy ops normalize to creation", async () => {
    let now = 1_800_000_000_000;
    const queue = createOfflineQueue(memoryStore(), scopeA, DEFAULT_QUEUE_LIMITS, () => now);
    const { op } = await queue.enqueue({ kind: "markAllRead" });
    expect(op.payload).toMatchObject({ kind: "markAllRead", cutoffAt: now });
    now += 60_000;
    const again = await queue.enqueue({ kind: "markAllRead" });
    expect(again.coalesced).toBe(true);
    expect(again.op.payload).toMatchObject({ cutoffAt: now });

    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    const createdAt = Date.now() - 1_000;
    store.data.set(
      key,
      JSON.stringify([
        {
          id: "legacy",
          userId: "user-a",
          orgId: "org-1",
          createdAt,
          updatedAt: createdAt,
          attempts: 0,
          nextAttemptAt: 0,
          status: "pending",
          lastError: null,
          payload: { kind: "markAllRead" },
        },
        {
          id: "forged-cutoff",
          userId: "user-a",
          orgId: "org-1",
          createdAt,
          updatedAt: createdAt,
          attempts: 0,
          nextAttemptAt: 0,
          status: "pending",
          lastError: null,
          payload: { kind: "markAllRead", cutoffAt: createdAt + 365 * 24 * 60 * 60 * 1000 },
        },
      ]),
    );
    const loaded = await createOfflineQueue(store, scopeA).list();
    expect(loaded[0]?.payload).toMatchObject({ cutoffAt: createdAt });
    const forged = loaded[1]?.payload;
    expect(forged?.kind === "markAllRead" ? forged.cutoffAt : null).toBeLessThanOrEqual(
      createdAt + 5 * 60 * 1000,
    );
  });

  test("future-dated operations are quarantined, never executed", async () => {
    const store = memoryStore();
    const key = "madrasti.offline.v1.queue.user-a.org-1";
    const future = Date.now() + 24 * 60 * 60 * 1000;
    store.data.set(
      key,
      JSON.stringify([
        {
          id: "from-the-future",
          userId: "user-a",
          orgId: "org-1",
          createdAt: future,
          updatedAt: future,
          attempts: 0,
          nextAttemptAt: 0,
          status: "pending",
          lastError: null,
          payload: { kind: "markAllRead" },
        },
      ]),
    );
    const queue = createOfflineQueue(store, scopeA);
    expect(await queue.counts()).toMatchObject({ pending: 0, corrupt: 1 });
  });

  test("clearOrgsExcept purges removed-org cache and keeps active + context", async () => {
    const store = memoryStore();
    const cache = createOfflineCache(store);
    await cache.put(scopeA, "sections", ["org-1"], 60_000);
    await cache.put(scopeA2, "sections", ["org-2"], 60_000);
    await cache.put({ userId: "user-a", orgId: NO_ORG }, "context", { ok: true }, 60_000);
    await cache.put(scopeB, "sections", ["other-user"], 60_000);
    const purged = await cache.clearOrgsExcept("user-a", new Set(["org-1"]));
    expect(purged).toEqual(["org-2"]);
    expect((await cache.get(scopeA, "sections"))?.data).toEqual(["org-1"]);
    expect(await cache.get(scopeA2, "sections")).toBeNull();
    expect((await cache.get({ userId: "user-a", orgId: NO_ORG }, "context"))?.data).toEqual({
      ok: true,
    });
    expect((await cache.get(scopeB, "sections"))?.data).toEqual(["other-user"]);
    expect([...store.data.keys()].some((key) => key.includes(".org-2."))).toBe(false);
  });
});

describe("peekCachedValue (opening mosaic school name)", () => {
  test("reads the current user's cache only, never another user's or a sealed one", async () => {
    storeModule.initOfflineStore(memoryStore());
    const noOrgA: OfflineScope = { userId: "user-a", orgId: NO_ORG };
    storeModule.setOfflineScope(noOrgA);
    await storeModule.cachedRead({
      scope: noOrgA,
      name: "context",
      ttlMs: 60_000,
      load: async () => ({ user_id: "user-a", school: "النور" }),
    });
    expect(await storeModule.peekCachedValue(noOrgA, "context")).toEqual({
      user_id: "user-a",
      school: "النور",
    });
    // Scope moved to another user: the previous school must not peek out.
    storeModule.setOfflineScope({ userId: "user-b", orgId: NO_ORG });
    expect(await storeModule.peekCachedValue(noOrgA, "context")).toBeNull();
    // Back as user-a it reads again, until sign-out seals the user.
    storeModule.setOfflineScope(noOrgA);
    expect(await storeModule.peekCachedValue(noOrgA, "context")).not.toBeNull();
    await storeModule.clearOfflineCacheForUser("user-a");
    expect(await storeModule.peekCachedValue(noOrgA, "context")).toBeNull();
    storeModule.setOfflineScope(null);
  });
});
