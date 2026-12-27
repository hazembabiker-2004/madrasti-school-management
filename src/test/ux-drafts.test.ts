import { describe, expect, it, vi } from "vitest";
import { createMemoryStore, parseOfflineKey, purgeOffline } from "@/lib/offline-core";
import {
  DRAFT_MAX_TTL_MS,
  createDraftAutosaver,
  deleteDraft,
  draftKey,
  formatDraftAgeAr,
  listDrafts,
  loadDraft,
  purgeDrafts,
  saveDraft,
} from "@/lib/ux/drafts";

const identity = { userId: "user-1", orgId: "org-1" };
const otherUser = { userId: "user-2", orgId: "org-1" };
const otherOrg = { userId: "user-1", orgId: "org-2" };
const scope = "grades:assessment-9";
const values = {
  rows: [
    { studentId: "s1", score: 18 },
    { studentId: "s2", score: null },
  ],
};

describe("draft save/load", () => {
  it("round-trips with saved/expiry metadata and age", () => {
    const store = createMemoryStore();
    const saved = saveDraft(store, identity, scope, values, { now: 1_000, ttlMs: 60_000 });
    expect(saved).toMatchObject({ ok: true, savedAt: 1_000, expiresAt: 61_000 });
    const loaded = loadDraft<typeof values>(store, identity, scope, { now: 11_000 });
    expect(loaded).toEqual({
      status: "found",
      data: values,
      savedAt: 1_000,
      expiresAt: 61_000,
      ageMs: 10_000,
    });
    expect(loadDraft(store, identity, "grades:other", { now: 11_000 })).toEqual({
      status: "missing",
    });
  });

  it("isolates by user and by organization", () => {
    const store = createMemoryStore();
    saveDraft(store, identity, scope, values, { now: 1_000 });
    expect(loadDraft(store, otherUser, scope, { now: 2_000 }).status).toBe("missing");
    expect(loadDraft(store, otherOrg, scope, { now: 2_000 }).status).toBe("missing");
    expect(loadDraft(store, identity, scope, { now: 2_000 }).status).toBe("found");
  });

  it("never serves bytes copied under a neighbouring identity's key", () => {
    const store = createMemoryStore();
    saveDraft(store, identity, scope, values, { now: 1_000 });
    const bytes = store.get(draftKey(identity, scope));
    expect(bytes).not.toBeNull();
    store.set(draftKey(otherUser, scope), bytes ?? "");
    expect(loadDraft(store, otherUser, scope, { now: 2_000 }).status).toBe("corrupt");
    // The forged copy is deleted; the original is untouched.
    expect(store.get(draftKey(otherUser, scope))).toBeNull();
    expect(loadDraft(store, identity, scope, { now: 2_000 }).status).toBe("found");
  });

  it("expires, deletes on sight, and clamps the lifetime to the cap", () => {
    const store = createMemoryStore();
    const saved = saveDraft(store, identity, scope, values, {
      now: 1_000,
      ttlMs: DRAFT_MAX_TTL_MS * 10,
    });
    expect(saved.ok && saved.expiresAt - saved.savedAt).toBe(DRAFT_MAX_TTL_MS);
    saveDraft(store, identity, scope, values, { now: 1_000, ttlMs: 5_000 });
    expect(loadDraft(store, identity, scope, { now: 6_000 }).status).toBe("expired");
    expect(store.get(draftKey(identity, scope))).toBeNull();
    expect(loadDraft(store, identity, scope, { now: 6_000 }).status).toBe("missing");
  });

  it("treats corrupt bytes and shape-mismatched drafts as corrupt and removes them", () => {
    const store = createMemoryStore();
    store.set(draftKey(identity, scope), "{broken");
    expect(loadDraft(store, identity, scope).status).toBe("corrupt");
    expect(store.get(draftKey(identity, scope))).toBeNull();
    saveDraft(store, identity, scope, { unexpected: true }, { now: 1_000 });
    const guarded = loadDraft<{ rows: unknown[] }>(store, identity, scope, {
      now: 2_000,
      validate: (data): data is { rows: unknown[] } =>
        typeof data === "object" &&
        data !== null &&
        Array.isArray((data as { rows?: unknown }).rows),
    });
    expect(guarded.status).toBe("corrupt");
  });

  it("rejects credentials, non-JSON values, oversize, and bad identity/scope", () => {
    const store = createMemoryStore();
    expect(saveDraft(store, identity, scope, { password: "x" })).toEqual({
      ok: false,
      reason: "sensitive-field",
    });
    expect(saveDraft(store, identity, scope, { nested: [{ apiToken: "x" }] }).ok).toBe(false);
    expect(saveDraft(store, identity, scope, { when: new Date(0) })).toEqual({
      ok: false,
      reason: "not-serializable",
    });
    expect(saveDraft(store, identity, scope, { n: Number.NaN }).ok).toBe(false);
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(saveDraft(store, identity, scope, cyclic).ok).toBe(false);
    expect(saveDraft(store, identity, scope, { blob: "x".repeat(500) }, { maxBytes: 100 })).toEqual(
      {
        ok: false,
        reason: "too-large",
      },
    );
    expect(saveDraft(store, { userId: "", orgId: "org-1" }, scope, values)).toEqual({
      ok: false,
      reason: "invalid-identity",
    });
    expect(saveDraft(store, identity, "  ", values)).toEqual({
      ok: false,
      reason: "invalid-scope",
    });
    expect(store.keys()).toEqual([]);
  });

  it("reports storage failure instead of claiming success", () => {
    const store = createMemoryStore();
    const broken = {
      ...store,
      set: () => undefined, // silently drops writes, like blocked storage
    };
    expect(saveDraft(broken, identity, scope, values)).toEqual({ ok: false, reason: "storage" });
  });
});

describe("draft lifecycle", () => {
  it("delete, list (metadata only, own identity), and purge", () => {
    const store = createMemoryStore();
    saveDraft(store, identity, "grades:a", values, { now: 1_000 });
    saveDraft(store, identity, "fees:b", values, { now: 2_000 });
    saveDraft(store, otherUser, "grades:a", values, { now: 3_000 });
    expect(listDrafts(store, identity, { now: 4_000 }).map((d) => d.scope)).toEqual([
      "fees:b",
      "grades:a",
    ]);
    deleteDraft(store, identity, "fees:b");
    expect(listDrafts(store, identity, { now: 4_000 })).toHaveLength(1);
    expect(purgeDrafts(store, identity)).toBe(1);
    expect(loadDraft(store, otherUser, "grades:a", { now: 4_000 }).status).toBe("found");
    expect(purgeDrafts(store)).toBe(1);
    expect(store.keys()).toEqual([]);
  });

  it("inherits the existing sign-out purge via the offline key shape", () => {
    const store = createMemoryStore();
    saveDraft(store, identity, scope, values, { now: 1_000 });
    const key = draftKey(identity, scope);
    expect(parseOfflineKey(key)).toMatchObject({
      userId: "user-1",
      orgId: "org-1",
      kind: "draft",
      scope,
    });
    // Same-user session purge keeps the draft; sign-out purge removes it.
    expect(purgeOffline(store, "user-1")).toBe(0);
    expect(loadDraft(store, identity, scope, { now: 2_000 }).status).toBe("found");
    expect(purgeOffline(store)).toBe(1);
    expect(store.keys()).toEqual([]);
  });

  it("formats the restore-banner age in plain Arabic", () => {
    expect(formatDraftAgeAr(5_000)).toBe("الآن");
    expect(formatDraftAgeAr(60_000)).toBe("قبل دقيقة");
    expect(formatDraftAgeAr(5 * 60_000)).toBe("قبل 5 دقيقة");
    expect(formatDraftAgeAr(2 * 60 * 60_000)).toBe("قبل ساعتين");
    expect(formatDraftAgeAr(3 * 24 * 60 * 60_000)).toBe("قبل 3 يوم");
  });
});

describe("draft autosaver", () => {
  it("debounces, writes only the latest values, and flushes on demand", () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryStore();
      const onSaved = vi.fn();
      const saver = createDraftAutosaver({
        store,
        identity,
        scope,
        delayMs: 800,
        now: () => 10_000,
        onSaved,
      });
      saver.schedule({ score: 1 });
      saver.schedule({ score: 2 });
      expect(saver.pending()).toBe(true);
      vi.advanceTimersByTime(799);
      expect(loadDraft(store, identity, scope, { now: 10_000 }).status).toBe("missing");
      vi.advanceTimersByTime(1);
      expect(onSaved).toHaveBeenCalledTimes(1);
      const loaded = loadDraft<{ score: number }>(store, identity, scope, { now: 10_000 });
      expect(loaded.status === "found" && loaded.data).toEqual({ score: 2 });
      expect(saver.pending()).toBe(false);
      expect(saver.flush()).toBeNull();

      saver.schedule({ score: 3 });
      expect(saver.flush()?.ok).toBe(true);
      const flushed = loadDraft<{ score: number }>(store, identity, scope, { now: 10_000 });
      expect(flushed.status === "found" && flushed.data).toEqual({ score: 3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancel drops queued values; failures reach onError", () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryStore();
      const onError = vi.fn();
      const saver = createDraftAutosaver({ store, identity, scope, onError });
      saver.schedule({ score: 1 });
      saver.cancel();
      vi.advanceTimersByTime(5_000);
      expect(loadDraft(store, identity, scope).status).toBe("missing");
      saver.schedule({ password: "x" });
      vi.advanceTimersByTime(5_000);
      expect(onError).toHaveBeenCalledWith({ ok: false, reason: "sensitive-field" });
    } finally {
      vi.useRealTimers();
    }
  });
});
