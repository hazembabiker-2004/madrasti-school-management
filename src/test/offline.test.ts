import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_QUEUE_BYTES,
  MAX_QUEUE_ENTRIES,
  MAX_SYNC_ATTEMPTS,
  QueuePersistError,
  applyFlushFailure,
  OfflineTimeoutError,
  QueueFullError,
  applySyncFailure,
  backoffMs,
  createMemoryStore,
  enqueueEntries,
  enqueueEntry,
  isNetworkError,
  loadQuarantine,
  loadQueue,
  nextDueEntry,
  offlineKey,
  parseOfflineKey,
  purgeOffline,
  quarantineKey,
  readReadCache,
  rearmEntry,
  removeFlushedEntry,
  saveQueue,
  summarizeQueue,
  withTimeout,
  writeReadCache,
  type QueueEntry,
} from "@/lib/offline-core";
import {
  clearOfflineData,
  currentQueue,
  discardParkedEntries,
  discardQuarantinedQueue,
  enqueueOffline,
  enqueueOfflineForToken,
  enqueueOfflineMany,
  exportQuarantinedQueue,
  getOfflineSnapshot,
  isCurrentIdentityToken,
  offlineIdentityToken,
  offlineRead,
  offlineReadSelf,
  queueForIdentity,
  retryParkedEntries,
  setOfflineOrg,
  setOfflineUser,
} from "@/lib/offline";

const A = { userId: "user-a", orgId: "org-1" };
const B = { userId: "user-b", orgId: "org-1" };
const A2 = { userId: "user-a", orgId: "org-2" };
const NOW = 1_700_000_000_000;

function entry(partial: Partial<QueueEntry>): QueueEntry {
  return {
    id: partial.id ?? "e1",
    userId: A.userId,
    orgId: A.orgId,
    kind: "attendance-save",
    sessionId: "s1",
    marks: [{ studentId: "st1", status: "present", minutesLate: "", note: "" }],
    createdAt: NOW,
    updatedAt: NOW,
    attempts: 0,
    nextAttemptAt: NOW,
    status: "pending",
    lastError: null,
    generation: 0,
    ...partial,
  };
}

describe("offline read cache isolation", () => {
  it("keys carry user+org and cannot be forged with separators", () => {
    const tricky = { userId: "a:org-2", orgId: "org-1" };
    const key = offlineKey(tricky, "read", "scope:x");
    expect(parseOfflineKey(key)).toEqual({
      userId: "a:org-2",
      orgId: "org-1",
      kind: "read",
      scope: "scope:x",
      quarantined: false,
    });
    expect(key).not.toBe(offlineKey({ userId: "a", orgId: "org-2" }, "read", "scope:x"));
  });

  it("serves only the same user+org", () => {
    const store = createMemoryStore();
    expect(writeReadCache(store, A, "dashboard:profile", { name: "x" }, 60_000, NOW)).toBe(true);
    expect(readReadCache(store, A, "dashboard:profile", NOW + 1)?.data).toEqual({ name: "x" });
    expect(readReadCache(store, B, "dashboard:profile", NOW + 1)).toBeNull();
    expect(readReadCache(store, A2, "dashboard:profile", NOW + 1)).toBeNull();
  });

  it("expires by TTL and deletes the expired copy", () => {
    const store = createMemoryStore();
    writeReadCache(store, A, "timetable:entries:t1", [1], 1_000, NOW);
    expect(readReadCache(store, A, "timetable:entries:t1", NOW + 999)).not.toBeNull();
    expect(readReadCache(store, A, "timetable:entries:t1", NOW + 1_000)).toBeNull();
    expect(store.keys()).toHaveLength(0);
  });

  it("refuses forbidden scopes and oversized entries", () => {
    const store = createMemoryStore();
    expect(writeReadCache(store, A, "auth:token", "x", 1_000, NOW)).toBe(false);
    expect(writeReadCache(store, A, "session", "x", 1_000, NOW)).toBe(false);
    expect(writeReadCache(store, A, "big", "x".repeat(600_000), 1_000, NOW)).toBe(false);
    expect(store.keys()).toHaveLength(0);
  });

  it("evicts oldest entries past the total budget", () => {
    const store = createMemoryStore();
    for (let i = 0; i < 5; i += 1) {
      writeReadCache(store, A, `school:list${i}`, "x".repeat(500_000), 60_000, NOW + i);
    }
    expect(readReadCache(store, A, "school:list0", NOW + 10)).toBeNull();
    expect(readReadCache(store, A, "school:list4", NOW + 10)).not.toBeNull();
  });

  it("purge keeps the current user and drops everyone else; full purge drops all", () => {
    const store = createMemoryStore();
    writeReadCache(store, A, "dashboard:profile", 1, 60_000, NOW);
    writeReadCache(store, B, "dashboard:profile", 2, 60_000, NOW);
    store.set("madrasti.lang", "ar");
    purgeOffline(store, A.userId);
    expect(readReadCache(store, A, "dashboard:profile", NOW)).not.toBeNull();
    expect(readReadCache(store, B, "dashboard:profile", NOW)).toBeNull();
    expect(store.get("madrasti.lang")).toBe("ar");
    purgeOffline(store);
    expect(store.keys()).toEqual(["madrasti.lang"]);
  });
});

describe("offline queue", () => {
  it("is FIFO and coalesces a re-save for the same session in place", () => {
    let queue = enqueueEntry([], entry({ id: "save-1" }), NOW);
    queue = enqueueEntry(queue, entry({ id: "save-2", sessionId: "s2" }), NOW);
    queue = enqueueEntry(
      queue,
      entry({
        id: "save-3",
        marks: [{ studentId: "st1", status: "absent", minutesLate: "", note: "" }],
      }),
      NOW + 5,
    );
    expect(queue.map((e) => e.id)).toEqual(["save-3", "save-2"]);
    expect(queue[0]?.generation).toBe(1);
    expect(queue[0]?.marks[0]?.status).toBe("absent");
    expect(queue[0]?.updatedAt).toBe(NOW + 5);
  });

  it("inserts a save before a queued close and coalesces duplicate closes", () => {
    let queue = enqueueEntry(
      [],
      entry({ id: "close-1", kind: "attendance-close", marks: [] }),
      NOW,
    );
    queue = enqueueEntry(queue, entry({ id: "save-1" }), NOW);
    queue = enqueueEntry(queue, entry({ id: "close-2", kind: "attendance-close", marks: [] }), NOW);
    expect(queue.map((e) => e.id)).toEqual(["save-1", "close-2"]);
  });

  it("re-arms a parked entry when the person saves again", () => {
    const parked = entry({ status: "conflict", attempts: 3, lastError: "SESSION_NOT_OPEN" });
    const queue = enqueueEntry([parked], entry({ id: "new" }), NOW + 9);
    expect(queue[0]).toMatchObject({ status: "pending", attempts: 0, lastError: null });
  });

  it("throws visibly instead of dropping when full", () => {
    const full = Array.from({ length: MAX_QUEUE_ENTRIES }, (_, i) =>
      entry({ id: `e${i}`, sessionId: `s${i}` }),
    );
    expect(() => enqueueEntry(full, entry({ id: "x", sessionId: "sx" }), NOW)).toThrow(
      QueueFullError,
    );
  });

  it("loads only the exact user+org and quarantines corrupt bytes", () => {
    const store = createMemoryStore();
    saveQueue(store, A, [entry({}), entry({ id: "other", userId: "user-b" })]);
    expect(loadQueue(store, A).map((e) => e.id)).toEqual(["e1"]);
    expect(loadQueue(store, B)).toEqual([]);

    const key = offlineKey(A, "queue", "attendance");
    store.set(key, "{not json");
    expect(loadQueue(store, A)).toEqual([]);
    expect(loadQuarantine(store, A)).toEqual(["{not json"]);
    expect(store.get(key)).toBeNull();
  });

  it("backoff grows exponentially and caps at five minutes", () => {
    expect(backoffMs(1)).toBe(5_000);
    expect(backoffMs(2)).toBe(10_000);
    expect(backoffMs(3)).toBe(20_000);
    expect(backoffMs(20)).toBe(1_800_000);
  });

  it("network failures retry with backoff then park as failed, never deleted", () => {
    let current = entry({});
    for (let i = 1; i < MAX_SYNC_ATTEMPTS; i += 1) {
      current = applySyncFailure(current, new TypeError("Failed to fetch"), NOW);
      expect(current.status).toBe("pending");
      expect(current.nextAttemptAt).toBe(NOW + backoffMs(i));
    }
    current = applySyncFailure(current, new TypeError("Failed to fetch"), NOW);
    expect(current.status).toBe("failed");
    expect(current.attempts).toBe(MAX_SYNC_ATTEMPTS);
  });

  it("backend refusals park immediately as conflict with their tag", () => {
    const failed = applySyncFailure(entry({}), { code: "P0001", message: "SESSION_NOT_OPEN" }, NOW);
    expect(failed).toMatchObject({ status: "conflict", lastError: "SESSION_NOT_OPEN" });
    expect(rearmEntry(failed, NOW + 1)).toMatchObject({
      status: "pending",
      attempts: 0,
      lastError: null,
    });
  });

  it("a parked or backing-off entry blocks only its own session", () => {
    const queue = [
      entry({ id: "parked", status: "conflict" }),
      entry({ id: "same-session-close", kind: "attendance-close", marks: [] }),
      entry({ id: "other-session", sessionId: "s2" }),
    ];
    expect(nextDueEntry(queue, NOW)?.id).toBe("other-session");
    const backingOff = [
      entry({ id: "waiting", nextAttemptAt: NOW + 60_000 }),
      entry({ id: "later", sessionId: "s2" }),
    ];
    expect(nextDueEntry(backingOff, NOW)?.id).toBe("later");
    expect(nextDueEntry(backingOff, NOW + 60_000)?.id).toBe("waiting");
  });

  it("summarizes by status", () => {
    expect(
      summarizeQueue([
        entry({}),
        entry({ id: "f", status: "failed" }),
        entry({ id: "c", status: "conflict" }),
      ]),
    ).toEqual({ pending: 1, failed: 1, conflict: 1, total: 3 });
  });
});

describe("network classification and timeout", () => {
  it("classifies fetch failures and timeouts as network, backend codes as answers", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new OfflineTimeoutError(15_000))).toBe(true);
    expect(isNetworkError({ name: "AbortError", message: "aborted" })).toBe(true);
    expect(isNetworkError({ code: "42501", message: "FORBIDDEN" })).toBe(false);
    expect(isNetworkError({ code: "P0001", message: "SESSION_NOT_OPEN" })).toBe(false);
    expect(isNetworkError(new Error("my_context returned an unexpected shape"))).toBe(false);
  });

  it("withTimeout resolves fast work and rejects slow work as network", async () => {
    await expect(withTimeout(Promise.resolve(7), 1_000)).resolves.toBe(7);
    const slow = new Promise((resolve) => setTimeout(() => resolve(7), 50));
    await expect(withTimeout(slow, 5)).rejects.toBeInstanceOf(OfflineTimeoutError);
    // Backend plain-object errors pass through untouched (code drives i18n).
    const backend = { code: "42501", message: "FORBIDDEN" };
    await expect(withTimeout(Promise.reject(backend), 1_000)).rejects.toBe(backend);
  });
});

describe("offline runtime", () => {
  afterEach(() => {
    clearOfflineData();
    setOfflineOrg(null);
    setOfflineUser(null);
    localStorage.clear();
  });

  it("caches fresh reads and serves them with a stale notice on network failure", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    await expect(
      offlineRead(A.orgId, "dashboard:profile", 60_000, async () => ({ name: "مدرسة" })),
    ).resolves.toEqual({ name: "مدرسة" });
    await expect(
      offlineRead(A.orgId, "dashboard:profile", 60_000, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).resolves.toEqual({ name: "مدرسة" });
    expect(getOfflineSnapshot().staleSince).not.toBeNull();
  });

  it("never masks a backend refusal with stale cache", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    await offlineRead(A.orgId, "dashboard:profile", 60_000, async () => ({ name: "x" }));
    await expect(
      offlineRead(A.orgId, "dashboard:profile", 60_000, async () => {
        throw { code: "42501", message: "FORBIDDEN" };
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("does not cache before an identity is known", async () => {
    await offlineRead(A.orgId, "dashboard:profile", 60_000, async () => ({ name: "x" }));
    expect(localStorage.length).toBe(0);
    await expect(
      offlineRead(A.orgId, "dashboard:profile", 60_000, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("a different user purges the previous user's cache and queue", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    await offlineRead(A.orgId, "dashboard:profile", 60_000, async () => ({ name: "x" }));
    enqueueOffline({
      id: "q1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [],
      createdAt: NOW,
      updatedAt: NOW,
      attempts: 0,
      nextAttemptAt: NOW,
      status: "pending",
      lastError: null,
    });
    expect(getOfflineSnapshot().queue.total).toBe(1);
    setOfflineUser(B.userId);
    expect(localStorage.length).toBe(0);
    expect(getOfflineSnapshot().queue.total).toBe(0);
  });

  it("sign-out purge removes queue and cache; parked retry/discard are explicit", () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    enqueueOffline({
      id: "q1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [],
      createdAt: NOW,
      updatedAt: NOW,
      attempts: MAX_SYNC_ATTEMPTS,
      nextAttemptAt: NOW,
      status: "failed",
      lastError: "NETWORK",
    });
    expect(getOfflineSnapshot().queue.failed).toBe(1);
    retryParkedEntries();
    expect(getOfflineSnapshot().queue).toMatchObject({ pending: 1, failed: 0 });
    discardParkedEntries(); // pending entries are not discarded
    expect(getOfflineSnapshot().queue.total).toBe(1);
    clearOfflineData();
    expect(getOfflineSnapshot().queue.total).toBe(0);
    expect(localStorage.length).toBe(0);
  });
});

describe("wave318 retest regressions (web)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearOfflineData();
    setOfflineOrg(null);
    setOfflineUser(null);
    localStorage.clear();
  });

  it("defect 2: re-save during an in-flight send survives flush success and failure", () => {
    const sent = entry({ id: "v1" });
    const requeued = enqueueEntry(
      [sent],
      entry({
        id: "v2",
        marks: [{ studentId: "st1", status: "absent", minutesLate: "", note: "" }],
      }),
      NOW + 1,
    );
    // Success of v1 must not delete v2's unsent marks.
    expect(removeFlushedEntry(requeued, sent).map((e) => e.id)).toEqual(["v2"]);
    // Failure of v1 must not park v2 either; it stays pending/due.
    const { queue, applied } = applyFlushFailure(
      requeued,
      sent,
      { code: "P0001", message: "SESSION_NOT_OPEN" },
      NOW + 2,
    );
    expect(applied).toBe(false);
    expect(queue[0]).toMatchObject({ id: "v2", status: "pending", generation: 1 });
    expect(nextDueEntry(queue, NOW + 2)?.id).toBe("v2");
  });

  it("defect 3: quota/blocked queue writes throw instead of claiming saved", () => {
    const quotaStore = {
      get: () => null,
      set: () => undefined, // setItem swallowed a QuotaExceededError
      remove: () => undefined,
      keys: () => [],
    };
    expect(() => saveQueue(quotaStore, A, [entry({})])).toThrow(QueuePersistError);
    // Runtime: enqueue surfaces the failure and snapshot shows it.
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(() =>
      enqueueOffline({
        id: "q1",
        kind: "attendance-save",
        sessionId: "s1",
        marks: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        attempts: 0,
        nextAttemptAt: Date.now(),
        status: "pending",
        lastError: null,
      }),
    ).toThrow(QueuePersistError);
    expect(getOfflineSnapshot().persistFailed).toBe(true);
    expect(getOfflineSnapshot().queue.total).toBe(0);
  });

  it("defects 3/14: queue byte budget rejects oversized marks visibly", () => {
    const bigMarks = Array.from({ length: 1000 }, (_, i) => ({
      studentId: `st${i}`,
      status: "present",
      minutesLate: "",
      note: "x".repeat(500),
    }));
    const queue = [
      entry({ id: "big1", marks: bigMarks }),
      entry({ id: "big2", sessionId: "s2", marks: bigMarks }),
    ];
    expect(JSON.stringify(queue).length).toBeGreaterThan(MAX_QUEUE_BYTES / 2);
    expect(() =>
      enqueueEntry(queue, entry({ id: "big3", sessionId: "s3", marks: bigMarks }), NOW),
    ).toThrow(QueueFullError);
    const store = createMemoryStore();
    expect(() =>
      saveQueue(store, A, [...queue, entry({ id: "big3", sessionId: "s3", marks: bigMarks })]),
    ).toThrow(QueueFullError);
  });

  it("defect 4: user switch mid-read never caches under the previous user; ctx user_id checked", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    let resolveFetch: (value: { user_id: string }) => void = () => undefined;
    const pending = offlineReadSelf(
      "ctx",
      60_000,
      () => new Promise<{ user_id: string }>((resolve) => (resolveFetch = resolve)),
    );
    setOfflineUser(B.userId); // purge happens while A's read is in flight
    resolveFetch({ user_id: B.userId }); // fetch actually ran under B
    await expect(pending).rejects.toMatchObject({ code: "OFFLINE_IDENTITY_CHANGED" });
    expect(localStorage.length).toBe(0);

    // Same-shape switch where payload names nobody: still not cached for A.
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    let resolvePlain: (value: { name: string }) => void = () => undefined;
    const plain = offlineRead(
      A.orgId,
      "dashboard:profile",
      60_000,
      () => new Promise<{ name: string }>((resolve) => (resolvePlain = resolve)),
    );
    setOfflineUser(B.userId);
    resolvePlain({ name: "b-data" });
    await expect(plain).rejects.toMatchObject({ code: "OFFLINE_IDENTITY_CHANGED" });
    expect(localStorage.length).toBe(0);
  });

  it("defect 4: clearOfflineData zeroes identity so no queue is resurrected", () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    clearOfflineData();
    expect(() =>
      enqueueOffline({
        id: "q1",
        kind: "attendance-save",
        sessionId: "s1",
        marks: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        attempts: 0,
        nextAttemptAt: Date.now(),
        status: "pending",
        lastError: null,
      }),
    ).toThrow("OFFLINE_NO_IDENTITY");
    expect(localStorage.length).toBe(0);
  });

  it("defect 6: quarantine survives same-user purge, exports, and deletes only explicitly", () => {
    const store = createMemoryStore();
    const key = offlineKey(A, "queue", "attendance");
    store.set(key, "{corrupt");
    expect(loadQueue(store, A, NOW)).toEqual([]);
    expect(loadQuarantine(store, A)).toEqual(["{corrupt"]);
    purgeOffline(store, A.userId); // ordinary same-user purge keeps it
    expect(loadQuarantine(store, A)).toEqual(["{corrupt"]);
    purgeOffline(store, B.userId); // another user appearing removes it
    expect(loadQuarantine(store, A)).toEqual([]);

    // Runtime surface: visible count + export + explicit discard.
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    localStorage.setItem(key, "{also corrupt");
    expect(getOfflineSnapshot().quarantined).toBe(0); // not yet loaded
    enqueueOffline({
      id: "q1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
      nextAttemptAt: Date.now(),
      status: "pending",
      lastError: null,
    });
    expect(getOfflineSnapshot().quarantined).toBe(1);
    expect(exportQuarantinedQueue()).toContain("{also corrupt");
    discardQuarantinedQueue();
    expect(getOfflineSnapshot().quarantined).toBe(0);
    expect(localStorage.getItem(quarantineKey(A))).toBeNull();
  });

  it("defect 7: backend code beats fetch message; gateway statuses retry, never conflict-freeze", () => {
    expect(isNetworkError({ code: "PGRST301", message: "Failed to fetch" })).toBe(false);
    expect(isNetworkError({ code: "PGRST301", status: 503 })).toBe(false);
    expect(isNetworkError({ status: 502 })).toBe(true);
    expect(isNetworkError({ status: 503 })).toBe(true);
    expect(isNetworkError({ status: 504 })).toBe(true);
    expect(isNetworkError({ status: 429 })).toBe(true);
    expect(isNetworkError({ status: 500 })).toBe(false);
    expect(isNetworkError(new TypeError("cannot read properties of undefined"))).toBe(false);
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError({ code: "57014", message: "canceling statement" })).toBe(false);
    // A 503 during flush stays pending with backoff, not conflict.
    const after = applySyncFailure(entry({}), { status: 503 }, NOW);
    expect(after).toMatchObject({ status: "pending", lastError: "NETWORK" });
    expect(after.nextAttemptAt).toBeGreaterThan(NOW);
  });

  it("defect 8: forged queue entries are quarantined, valid ones still load", () => {
    const store = createMemoryStore();
    const forged = [
      entry({ id: "ok" }),
      { ...entry({ id: "bad-status", sessionId: "s2" }), status: "weird" },
      { ...entry({ id: "bad-next", sessionId: "s3" }), nextAttemptAt: "x" },
      { ...entry({ id: "no-marks", sessionId: "s4" }), marks: undefined },
      {
        ...entry({ id: "bad-mark", sessionId: "s5" }),
        marks: [{ studentId: "st1", status: "evil", minutesLate: "", note: "" }],
      },
      entry({ id: "dup-slot" }), // same session+kind as ok
    ];
    store.set(offlineKey(A, "queue", "attendance"), JSON.stringify(forged));
    const loaded = loadQueue(store, A, NOW);
    expect(loaded.map((e) => e.id)).toEqual(["ok"]);
    expect(loadQuarantine(store, A)).toHaveLength(1);
    expect(loadQuarantine(store, A)[0]).toContain("bad-status");
    // Stored queue was rewritten with only the valid entry.
    expect(loadQueue(store, A, NOW).map((e) => e.id)).toEqual(["ok"]);
  });

  it("defect 9: copied read bytes and forged expiry are never served", () => {
    const store = createMemoryStore();
    writeReadCache(store, A, "dashboard:profile", { name: "a" }, 60_000, NOW);
    const rawA = store.get(offlineKey(A, "read", "dashboard:profile"));
    store.set(offlineKey(B, "read", "dashboard:profile"), rawA ?? "");
    expect(readReadCache(store, B, "dashboard:profile", NOW + 1)).toBeNull();
    // Forged far-future expiry (year 2100) is rejected and removed.
    const forged = JSON.stringify({
      v: 2,
      userId: A.userId,
      orgId: A.orgId,
      scope: "dashboard:profile",
      savedAt: NOW,
      expiresAt: Date.UTC(2100, 0, 1),
      data: { name: "forged" },
    });
    store.set(offlineKey(A, "read", "dashboard:profile"), forged);
    expect(readReadCache(store, A, "dashboard:profile", NOW + 1)).toBeNull();
    // Legacy identity-less envelope is not served.
    store.set(
      offlineKey(A, "read", "dashboard:profile"),
      JSON.stringify({ savedAt: NOW, expiresAt: NOW + 60_000, data: { name: "legacy" } }),
    );
    expect(readReadCache(store, A, "dashboard:profile", NOW + 1)).toBeNull();
  });

  it("defect 11: save+close at capacity is atomic — neither half-queues", () => {
    const almostFull = Array.from({ length: MAX_QUEUE_ENTRIES - 1 }, (_, i) =>
      entry({ id: `e${i}`, sessionId: `s${i}` }),
    );
    expect(() =>
      enqueueEntries(
        almostFull,
        [
          entry({ id: "save-x", sessionId: "sx" }),
          entry({ id: "close-x", sessionId: "sx", kind: "attendance-close", marks: [] }),
        ],
        NOW,
      ),
    ).toThrow(QueueFullError);
    expect(almostFull).toHaveLength(MAX_QUEUE_ENTRIES - 1);

    // Runtime: the stored queue is untouched after the failed pair.
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    const now = Date.now();
    for (let i = 0; i < MAX_QUEUE_ENTRIES - 1; i += 1) {
      enqueueOffline({
        id: `e${i}`,
        kind: "attendance-save",
        sessionId: `s${i}`,
        marks: [],
        createdAt: now,
        updatedAt: now,
        attempts: 0,
        nextAttemptAt: now,
        status: "pending",
        lastError: null,
      });
    }
    expect(() =>
      enqueueOfflineMany([
        {
          id: "save-x",
          kind: "attendance-save",
          sessionId: "sx",
          marks: [],
          createdAt: now,
          updatedAt: now,
          attempts: 0,
          nextAttemptAt: now,
          status: "pending",
          lastError: null,
        },
        {
          id: "close-x",
          kind: "attendance-close",
          sessionId: "sx",
          marks: [],
          createdAt: now,
          updatedAt: now,
          attempts: 0,
          nextAttemptAt: now,
          status: "pending",
          lastError: null,
        },
      ]),
    ).toThrow(QueueFullError);
    expect(getOfflineSnapshot().queue.total).toBe(MAX_QUEUE_ENTRIES - 1);
  });

  it("defect 15: stale notice does not leak across organizations", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    await offlineRead(A.orgId, "dashboard:profile", 60_000, async () => ({ name: "x" }));
    await offlineRead(A.orgId, "dashboard:profile", 60_000, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(getOfflineSnapshot().staleSince).not.toBeNull();
    setOfflineOrg(A2.orgId);
    expect(getOfflineSnapshot().staleSince).toBeNull();
    setOfflineOrg(A.orgId);
    expect(getOfflineSnapshot().staleSince).not.toBeNull();
  });

  it("R1: identity token carries the organization; token queueing stays in the captured org", () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    const token = offlineIdentityToken();
    expect(isCurrentIdentityToken(token)).toBe(true);
    setOfflineOrg(A2.orgId); // organization switch mid-write
    expect(isCurrentIdentityToken(token)).toBe(false);
    const now = Date.now();
    enqueueOfflineForToken(token, {
      id: "q-org1",
      kind: "attendance-save",
      sessionId: "s1",
      marks: [{ studentId: "st1", status: "present", minutesLate: "", note: "" }],
      createdAt: now,
      updatedAt: now,
      attempts: 0,
      nextAttemptAt: now,
      status: "pending",
      lastError: null,
    });
    // Landed under org-1, the scope the write started in — org-2's
    // queue (the current one) never sees it.
    expect(queueForIdentity(A).map((e) => [e.id, e.orgId])).toEqual([["q-org1", A.orgId]]);
    expect(queueForIdentity(A2)).toEqual([]);
    expect(currentQueue()).toEqual([]);

    // A user switch makes the same token unusable, visibly, and the
    // entry is not re-homed under the new session either.
    setOfflineUser(B.userId);
    expect(() =>
      enqueueOfflineForToken(token, {
        id: "q-late",
        kind: "attendance-close",
        sessionId: "s1",
        marks: [],
        createdAt: now,
        updatedAt: now,
        attempts: 0,
        nextAttemptAt: now,
        status: "pending",
        lastError: null,
      }),
    ).toThrow(expect.objectContaining({ code: "OFFLINE_IDENTITY_CHANGED" }));
    expect(queueForIdentity(B)).toEqual([]);
    expect(queueForIdentity(A)).toEqual([]);
    // Even switching back to the original user cannot resurrect it:
    // the generation moved with each user change.
    setOfflineUser(A.userId);
    expect(() =>
      enqueueOfflineForToken(token, {
        id: "q-late",
        kind: "attendance-close",
        sessionId: "s1",
        marks: [],
        createdAt: now,
        updatedAt: now,
        attempts: 0,
        nextAttemptAt: now,
        status: "pending",
        lastError: null,
      }),
    ).toThrow(expect.objectContaining({ code: "OFFLINE_IDENTITY_CHANGED" }));
    expect(localStorage.length).toBe(0);
  });

  it("R5: saveQueue quarantines only its own identity's corrupt entries, never foreign ones", () => {
    const store = createMemoryStore();
    const foreignUser = entry({
      id: "foreign-user",
      userId: B.userId,
      sessionId: "s-foreign",
      marks: [{ studentId: "st9", status: "absent", minutesLate: "", note: "ملاحظة مستخدم آخر" }],
    });
    const foreignOrg = entry({
      id: "foreign-org",
      orgId: A2.orgId,
      sessionId: "s-foreign-org",
      marks: [{ studentId: "st8", status: "late", minutesLate: "5", note: "ملاحظة مؤسسة أخرى" }],
    });
    const corruptOwn = { ...entry({ id: "bad-own", sessionId: "s-bad" }), status: "weird" };
    // Bytes as rewritten between load and save (another tab): a valid
    // foreign entry beside this identity's corrupt one.
    store.set(
      offlineKey(A, "queue", "attendance"),
      JSON.stringify([foreignUser, foreignOrg, corruptOwn]),
    );
    saveQueue(store, A, [entry({ id: "kept" })]);
    const quarantine = loadQuarantine(store, A);
    expect(quarantine).toHaveLength(1);
    expect(quarantine[0]).toContain("bad-own");
    expect(quarantine[0]).not.toContain("foreign-user");
    expect(quarantine[0]).not.toContain("foreign-org");
    expect(quarantine[0]).not.toContain("ملاحظة مستخدم آخر");
    expect(quarantine[0]).not.toContain("ملاحظة مؤسسة أخرى");
    expect(loadQueue(store, A).map((e) => e.id)).toEqual(["kept"]);
  });

  it("R6: org switch mid-read refuses delivery to the old caller; cache stays correctly scoped", async () => {
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
    let resolveFetch: (value: { name: string }) => void = () => undefined;
    const pending = offlineRead(
      A.orgId,
      "dashboard:profile",
      60_000,
      () => new Promise<{ name: string }>((resolve) => (resolveFetch = resolve)),
    );
    setOfflineOrg(A2.orgId); // switched away while org-1 read in flight
    resolveFetch({ name: "org-1-data" });
    await expect(pending).rejects.toMatchObject({ code: "OFFLINE_IDENTITY_CHANGED" });

    // The fresh copy was cached under org-1 only: back in org-1 a
    // network failure serves it stale; org-2 never sees it.
    setOfflineOrg(A.orgId);
    await expect(
      offlineRead(A.orgId, "dashboard:profile", 60_000, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).resolves.toEqual({ name: "org-1-data" });
    setOfflineOrg(A2.orgId);
    await expect(
      offlineRead(A2.orgId, "dashboard:profile", 60_000, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toBeInstanceOf(TypeError);

    // Stale org-1 data is not served across a switch either.
    setOfflineOrg(A.orgId);
    let rejectFetch: (error: unknown) => void = () => undefined;
    const failing = offlineRead(
      A.orgId,
      "dashboard:profile",
      60_000,
      () => new Promise<{ name: string }>((_resolve, reject) => (rejectFetch = reject)),
    );
    setOfflineOrg(A2.orgId);
    rejectFetch(new TypeError("Failed to fetch"));
    await expect(failing).rejects.toMatchObject({ code: "OFFLINE_IDENTITY_CHANGED" });

    // A read started before any organization was current (shell
    // mount) is refused too when the shell settles elsewhere, but
    // settling on the requested organization delivers normally, and
    // "self" ctx reads are exempt from organization settling.
    setOfflineOrg(null);
    let resolveEarly: (value: { name: string }) => void = () => undefined;
    const early = offlineRead(
      A.orgId,
      "dashboard:early",
      60_000,
      () => new Promise<{ name: string }>((resolve) => (resolveEarly = resolve)),
    );
    setOfflineOrg(A2.orgId);
    resolveEarly({ name: "org-1-early" });
    await expect(early).rejects.toMatchObject({ code: "OFFLINE_IDENTITY_CHANGED" });

    setOfflineOrg(null);
    let resolveSelf: (value: { user_id: string }) => void = () => undefined;
    const self = offlineReadSelf(
      "ctx",
      60_000,
      () => new Promise<{ user_id: string }>((resolve) => (resolveSelf = resolve)),
    );
    setOfflineOrg(A.orgId);
    resolveSelf({ user_id: A.userId });
    await expect(self).resolves.toEqual({ user_id: A.userId });
  });
});
