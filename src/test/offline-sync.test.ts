import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const attendanceApi = vi.hoisted(() => ({
  saveMarks: vi.fn(),
  closeSession: vi.fn(),
}));

vi.mock("@/lib/attendance-api", () => attendanceApi);
vi.mock("@/lib/phase-db", () => ({ db: { from: vi.fn() } }));
vi.mock("@/lib/session", () => ({
  unwrap: (result: { data: unknown; error: unknown }) => {
    if (result.error) throw result.error;
    return result.data;
  },
}));

import {
  clearOfflineData,
  currentQueue,
  queueForIdentity,
  setOfflineOrg,
  setOfflineUser,
} from "@/lib/offline";
import { closeAttendanceOrQueue, saveAttendanceOrQueue } from "@/lib/offline-sync";
import type { MarkDraft } from "@/lib/attendance";

const A = { userId: "user-a", orgId: "org-1" };
const A2 = { userId: "user-a", orgId: "org-2" };
const B = { userId: "user-b", orgId: "org-1" };
const MARKS: MarkDraft[] = [{ studentId: "st1", status: "present", minutesLate: "", note: "" }];

describe("wave318 R1: organization switch mid-save/close (web)", () => {
  beforeEach(() => {
    attendanceApi.saveMarks.mockReset();
    attendanceApi.closeSession.mockReset();
    setOfflineUser(A.userId);
    setOfflineOrg(A.orgId);
  });

  afterEach(() => {
    clearOfflineData();
    setOfflineOrg(null);
    setOfflineUser(null);
    localStorage.clear();
  });

  it("network-failed save queues marks under org-1, never org-2", async () => {
    attendanceApi.saveMarks.mockImplementation(async () => {
      setOfflineOrg(A2.orgId); // switch while the send is in flight
      throw new TypeError("Failed to fetch");
    });
    await expect(saveAttendanceOrQueue("session-1", MARKS)).resolves.toBe("queued");
    expect(queueForIdentity(A).map((e) => [e.kind, e.sessionId, e.orgId])).toEqual([
      ["attendance-save", "session-1", A.orgId],
    ]);
    expect(queueForIdentity(A).at(0)?.marks).toEqual(MARKS);
    expect(queueForIdentity(A2)).toEqual([]);
    expect(currentQueue()).toEqual([]); // org-2 is current and stays clean
  });

  it("network-failed save+close queues the pair atomically under org-1", async () => {
    attendanceApi.saveMarks.mockImplementation(async () => {
      setOfflineOrg(A2.orgId);
      throw new TypeError("Failed to fetch");
    });
    await expect(closeAttendanceOrQueue("session-1", MARKS)).resolves.toBe("queued");
    expect(queueForIdentity(A).map((e) => [e.kind, e.orgId])).toEqual([
      ["attendance-save", A.orgId],
      ["attendance-close", A.orgId],
    ]);
    expect(queueForIdentity(A2)).toEqual([]);
    expect(attendanceApi.closeSession).not.toHaveBeenCalled();
  });

  it("close failing after marks landed queues only the close, under org-1", async () => {
    attendanceApi.saveMarks.mockResolvedValue(undefined);
    attendanceApi.closeSession.mockImplementation(async () => {
      setOfflineOrg(A2.orgId);
      throw new TypeError("Failed to fetch");
    });
    await expect(closeAttendanceOrQueue("session-1", MARKS)).resolves.toBe("queued");
    expect(queueForIdentity(A).map((e) => [e.kind, e.orgId])).toEqual([
      ["attendance-close", A.orgId],
    ]);
    expect(queueForIdentity(A2)).toEqual([]);
  });

  it("user switch mid-save fails visibly and queues under nobody", async () => {
    attendanceApi.saveMarks.mockImplementation(async () => {
      setOfflineUser(B.userId);
      throw new TypeError("Failed to fetch");
    });
    await expect(saveAttendanceOrQueue("session-1", MARKS)).rejects.toMatchObject({
      code: "OFFLINE_IDENTITY_CHANGED",
    });
    expect(queueForIdentity(A)).toEqual([]);
    expect(queueForIdentity(B)).toEqual([]);
    expect(localStorage.length).toBe(0);
  });
});
