// Live app mirror rules: honest sync counts, action phases, instant
// paint composition, skeleton shape, and the build-weight gradle
// properties. Pure rules only — components render these verbatim.

import { describe, expect, test } from "bun:test";

import {
  actionAcceptsTap,
  actionPhaseAfter,
  instantParts,
  skeletonLineWidths,
  skeletonRows,
  syncQueueView,
} from "./live-ux";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const hardening = require("../../plugins/with-madrasti-hardening.js");

const base = {
  pending: 0,
  failed: 0,
  corrupt: 0,
  syncing: false,
  connectivity: "online" as const,
  peak: 0,
  lastFlushSent: 0,
  lastFlushAt: null,
  now: 100_000,
  lite: false,
  reduceMotion: false,
};

describe("sync queue view: honest counts", () => {
  test("idle when nothing waits, failed, or was just sent", () => {
    expect(syncQueueView(base).phase).toBe("idle");
  });

  test("waiting offline: cards rest, count is the real pending", () => {
    const view = syncQueueView({ ...base, pending: 9, connectivity: "offline" });
    expect(view.phase).toBe("waiting");
    expect(view.waiting).toBe(9);
    expect(view.sending).toBe(0);
    expect(view.cards).toBe(5);
    expect(view.overflow).toBe(4);
    expect(view.animate).toBe(false);
  });

  test("sending: at most one in flight, done is peak minus pending", () => {
    const view = syncQueueView({ ...base, pending: 3, syncing: true, peak: 7 });
    expect(view.phase).toBe("sending");
    expect(view.sending).toBe(1);
    expect(view.waiting).toBe(2);
    expect(view.done).toBe(4);
    expect(view.total).toBe(7);
    expect(view.animate).toBe(true);
  });

  test("reduced motion and lite cap the moving parts, never the count", () => {
    const view = syncQueueView({
      ...base,
      pending: 8,
      syncing: true,
      peak: 8,
      lite: true,
      reduceMotion: true,
    });
    expect(view.cards).toBe(3);
    expect(view.overflow).toBe(5);
    expect(view.animate).toBe(false);
    expect(view.waiting + view.sending).toBe(8);
  });

  test("review is failed + corrupt, visible until resolved", () => {
    const view = syncQueueView({ ...base, pending: 1, failed: 2, corrupt: 1 });
    expect(view.phase).toBe("review");
    expect(view.review).toBe(3);
  });

  test("done stamp only after a flush that really sent, briefly", () => {
    const stamped = syncQueueView({ ...base, lastFlushSent: 4, lastFlushAt: 99_000 });
    expect(stamped.phase).toBe("done");
    expect(stamped.done).toBe(4);
    const rested = syncQueueView({ ...base, lastFlushSent: 4, lastFlushAt: 80_000 });
    expect(rested.phase).toBe("idle");
    expect(rested.done).toBe(0);
    // A stamp never hides work still waiting or needing review.
    const busy = syncQueueView({
      ...base,
      pending: 1,
      lastFlushSent: 4,
      lastFlushAt: 99_000,
    });
    expect(busy.phase).toBe("waiting");
    expect(busy.done).toBe(0);
  });

  test("garbage counts clamp to zero, never negative or NaN", () => {
    const view = syncQueueView({ ...base, pending: -3, failed: Number.NaN, peak: -1 });
    expect(view.phase).toBe("idle");
    expect(view.waiting).toBe(0);
    expect(view.review).toBe(0);
  });
});

describe("live action phases", () => {
  test("resolved false is error; anything else resolved is success", () => {
    expect(actionPhaseAfter(false)).toBe("error");
    expect(actionPhaseAfter(true)).toBe("success");
    expect(actionPhaseAfter(undefined)).toBe("success");
  });

  test("duplicate taps refused while busy and while success is stamped", () => {
    expect(actionAcceptsTap("idle")).toBe(true);
    expect(actionAcceptsTap("error")).toBe(true);
    expect(actionAcceptsTap("busy")).toBe(false);
    expect(actionAcceptsTap("success")).toBe(false);
  });
});

describe("instant paint composition", () => {
  test("paints only when every piece is in hand, composed whole", () => {
    const painted: { a: number; b: string }[] = [];
    const paint = instantParts<{ a: number; b: string }, { a: number; b: string }>(
      (value) => painted.push(value),
      (parts) =>
        parts.a !== undefined && parts.b !== undefined ? { a: parts.a, b: parts.b } : null,
    );
    paint("a")(1);
    expect(painted).toEqual([]);
    paint("b")("x");
    expect(painted).toEqual([{ a: 1, b: "x" }]);
  });
});

describe("live skeleton shape", () => {
  test("lite gets fewer rows; widths stay inside the sheet", () => {
    expect(skeletonRows(true)).toBeLessThan(skeletonRows(false));
    for (let row = 0; row < 6; row += 1) {
      for (const width of skeletonLineWidths(row)) {
        expect(width).toBeGreaterThan(0);
        expect(width).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("build weight gradle properties", () => {
  test("R8 full mode and PNG crunch join minify/shrink/Hermes", () => {
    const result = hardening.__test.applyGradleProperties([]);
    const props = Object.fromEntries(
      result.map((item: { key: string; value: string }) => [item.key, item.value]),
    );
    expect(props["android.enableR8.fullMode"]).toBe("true");
    expect(props["android.enablePngCrunchInReleaseBuilds"]).toBe("true");
    expect(props["android.enableMinifyInReleaseBuilds"]).toBe("true");
    expect(props["android.enableShrinkResourcesInReleaseBuilds"]).toBe("true");
    expect(props.hermesEnabled).toBe("true");
  });
});

// ---------------------------------------------------------------------
// Runtime wiring: instant paint, in-flight dedupe, freshness window,
// and per-operation flush progress (the counts behind the cards).

import { createOfflineQueue } from "./offline-queue";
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

const liveScope = { userId: "user-live", orgId: "org-live" };

describe("instant paint + dedupe + freshness (offline store)", () => {
  test("cached copy paints before the network answers; fresh replaces it", async () => {
    storeModule.initOfflineStore(memoryStore());
    storeModule.setOfflineScope(liveScope);
    storeModule.noteNetworkSuccess();
    await storeModule.cachedReadMeta({
      scope: liveScope,
      name: "sections",
      ttlMs: 60_000,
      load: async () => ["cached"],
    });
    const painted: string[][] = [];
    let release!: (value: string[]) => void;
    const pending = storeModule.cachedReadMeta({
      scope: liveScope,
      name: "sections",
      ttlMs: 60_000,
      onCached: (meta) => painted.push(meta.data),
      load: () =>
        new Promise<string[]>((resolve) => {
          release = resolve;
        }),
    });
    // Let the cache peek land while the network is still hanging.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(painted).toEqual([["cached"]]);
    expect(storeModule.getOfflineState().servingStale).toBe(true);
    release(["fresh"]);
    const result = await pending;
    expect(result.data).toEqual(["fresh"]);
    expect(result.stale).toBe(false);
    expect(storeModule.getOfflineState().servingStale).toBe(false);
  });

  test("concurrent reads of one name share one network request", async () => {
    let loads = 0;
    const load = async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return ["shared"];
    };
    const [a, b] = await Promise.all([
      storeModule.cachedReadMeta({ scope: liveScope, name: "terms", ttlMs: 60_000, load }),
      storeModule.cachedReadMeta({ scope: liveScope, name: "terms", ttlMs: 60_000, load }),
    ]);
    expect(loads).toBe(1);
    expect(a.data).toEqual(["shared"]);
    expect(b.data).toEqual(["shared"]);
  });

  test("inside the freshness window the cache answers with no request", async () => {
    let loads = 0;
    const result = await storeModule.cachedReadMeta({
      scope: liveScope,
      name: "terms",
      ttlMs: 60_000,
      freshMs: 60_000,
      load: async () => {
        loads += 1;
        return ["network"];
      },
    });
    expect(loads).toBe(0);
    expect(result.data).toEqual(["shared"]);
    expect(result.stale).toBe(false);
  });

  test("a server refusal withdraws the stale claim", async () => {
    const painted: string[][] = [];
    await expect(
      storeModule.cachedReadMeta({
        scope: liveScope,
        name: "sections",
        ttlMs: 60_000,
        onCached: (meta) => painted.push(meta.data),
        load: async () => {
          throw { code: "42501", message: "permission denied" };
        },
      }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(painted).toEqual([["fresh"]]);
    expect(storeModule.getOfflineState().servingStale).toBe(false);
    storeModule.setOfflineScope(null);
  });
});

describe("flush progress (queue)", () => {
  test("onProgress fires after each persisted outcome with real counts", async () => {
    const queue = createOfflineQueue(memoryStore(), liveScope);
    await queue.enqueue({ kind: "markAllRead" });
    await queue.enqueue({
      kind: "setNotificationState",
      notificationId: "n-1",
      read: true,
      archived: null,
    });
    const progress: { sent: number; remaining: number }[] = [];
    const summary = await queue.flush(
      async () => undefined,
      undefined,
      (snapshot) => progress.push({ sent: snapshot.sent, remaining: snapshot.remaining }),
    );
    expect(summary.sent).toBe(2);
    expect(progress).toEqual([
      { sent: 1, remaining: 1 },
      { sent: 2, remaining: 0 },
    ]);
  });
});
