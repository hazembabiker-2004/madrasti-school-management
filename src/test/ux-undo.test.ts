import { describe, expect, it, vi } from "vitest";
import { UNDO_MAX_WINDOW_MS, UNDO_MIN_WINDOW_MS, createUndoManager } from "@/lib/ux/undo";

/** Manual clock + timers so window behaviour is exact, not slept through. */
function harness(start = 1_000) {
  let clock = start;
  // Keyed by the real timer handle itself: the manager only ever hands
  // the handle back to clearTimer, so identity is all the harness
  // needs -- no invented numeric id and no cast through unknown. The
  // underlying timer is parked far in the future and cleared on fire,
  // so the manual clock alone decides when callbacks run.
  const timers = new Map<ReturnType<typeof setTimeout>, { at: number; callback: () => void }>();
  return {
    now: () => clock,
    setTimer: (callback: () => void, ms: number) => {
      const handle = setTimeout(() => undefined, 2_147_483_647);
      // A still-pending manual timer must never hold the test process.
      if (typeof handle === "object") handle.unref();
      timers.set(handle, { at: clock + ms, callback });
      return handle;
    },
    clearTimer: (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      timers.delete(timer);
    },
    advance(ms: number) {
      clock += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= clock) {
          clearTimeout(handle);
          timers.delete(handle);
          timer.callback();
        }
      }
    },
    /** Move the clock without firing timers (throttled background tab). */
    jump(ms: number) {
      clock += ms;
    },
  };
}

describe("undo manager", () => {
  it("offers a labelled pending action with a draining window", () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 8_000 });
    expect(manager.getSnapshot()).toEqual({ status: "idle" });
    const id = manager.offer({ label: "تمت أرشفة الطالب", undo: () => undefined });
    const snapshot = manager.getSnapshot();
    expect(snapshot).toMatchObject({
      status: "pending",
      id,
      label: "تمت أرشفة الطالب",
      actionLabel: "تراجع",
      remainingMs: 8_000,
      progress: 1,
    });
    h.advance(2_000);
    const later = manager.getSnapshot();
    expect(later.status === "pending" && later.remainingMs).toBe(6_000);
    expect(later.status === "pending" && later.progress).toBeCloseTo(0.75);
  });

  it("undo inside the window runs undo once and never commits", async () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 8_000 });
    const undo = vi.fn();
    const commit = vi.fn();
    manager.offer({ label: "تم الحذف", undo, commit });
    h.advance(3_000);
    await expect(manager.undo()).resolves.toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    h.advance(60_000);
    expect(commit).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toEqual({ status: "idle" });
    await expect(manager.undo()).resolves.toBe(false);
  });

  it("expiry commits exactly once and reports through onExpire", async () => {
    const h = harness();
    const onExpire = vi.fn();
    const manager = createUndoManager({ ...h, windowMs: 5_000, onExpire });
    const undo = vi.fn();
    const commit = vi.fn();
    manager.offer({ label: "تمت الأرشفة", undo, commit });
    h.advance(5_000);
    // Let the fire-and-forget commit settle.
    await Promise.resolve();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(onExpire).toHaveBeenCalledWith("تمت الأرشفة");
    expect(undo).not.toHaveBeenCalled();
    await expect(manager.undo()).resolves.toBe(false);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("a throttled timer cannot extend the window: late undo commits and refuses", async () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 5_000 });
    const undo = vi.fn();
    const commit = vi.fn();
    manager.offer({ label: "تم الحذف", undo, commit });
    h.jump(9_000); // background tab: clock moved, timer never fired
    await expect(manager.undo()).resolves.toBe(false);
    expect(undo).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("offering a new action commits the previous one", async () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 8_000 });
    const firstCommit = vi.fn();
    manager.offer({ label: "الأول", undo: () => undefined, commit: firstCommit });
    manager.offer({ label: "الثاني", undo: () => undefined });
    await Promise.resolve();
    expect(firstCommit).toHaveBeenCalledTimes(1);
    const snapshot = manager.getSnapshot();
    expect(snapshot.status === "pending" && snapshot.label).toBe("الثاني");
  });

  it("dismiss commits immediately; dispose commits by default", async () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 8_000 });
    const commit = vi.fn();
    manager.offer({ label: "تمت الأرشفة", undo: () => undefined, commit });
    await expect(manager.dismiss()).resolves.toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);
    await expect(manager.dismiss()).resolves.toBe(false);

    const disposeCommit = vi.fn();
    manager.offer({ label: "تم الحذف", undo: () => undefined, commit: disposeCommit });
    await manager.dispose();
    expect(disposeCommit).toHaveBeenCalledTimes(1);
  });

  it("clamps the window so undo is never too short to reach or endless", () => {
    const h = harness();
    const manager = createUndoManager({ ...h, windowMs: 10 });
    manager.offer({ label: "قصير", undo: () => undefined });
    const short = manager.getSnapshot();
    expect(short.status === "pending" && short.remainingMs).toBe(UNDO_MIN_WINDOW_MS);
    manager.offer({ label: "طويل", undo: () => undefined, windowMs: 999_999 });
    const long = manager.getSnapshot();
    expect(long.status === "pending" && long.remainingMs).toBe(UNDO_MAX_WINDOW_MS);
  });

  it("async undo is awaited; failures reach onError and do not commit", async () => {
    const h = harness();
    const onError = vi.fn();
    const manager = createUndoManager({ ...h, onError });
    const commit = vi.fn();
    manager.offer({
      label: "تم الحذف",
      undo: async () => {
        throw new Error("server refused");
      },
      commit,
    });
    await expect(manager.undo()).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "undo");
    expect(commit).not.toHaveBeenCalled();
    expect(manager.getSnapshot()).toEqual({ status: "idle" });
  });

  it("subscribers see offer and resolution, and can unsubscribe", async () => {
    const h = harness();
    const manager = createUndoManager({ ...h });
    const seen: string[] = [];
    const unsubscribe = manager.subscribe((snapshot) => seen.push(snapshot.status));
    manager.offer({ label: "تمت الأرشفة", undo: () => undefined });
    await manager.undo();
    unsubscribe();
    manager.offer({ label: "أخرى", undo: () => undefined });
    expect(seen).toEqual(["pending", "idle"]);
  });
});
