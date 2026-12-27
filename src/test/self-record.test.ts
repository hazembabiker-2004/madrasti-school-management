// «لي/أبنائي» derivations and the grouped notification view
// (UI/UX wave 2026-12-27). Pure logic over already-loaded rows:
// published results only, live invoices only, today's active
// lessons only, and a digest view that surfaces urgent items first
// without claiming any push delivery.
import { describe, expect, it } from "vitest";

import {
  buildNotificationDigestView,
  formatDigestTime,
} from "@/components/app/notification-digest";
import type { AppNotification } from "@/lib/notifications";
import {
  latestPublishedResults,
  selfKind,
  selfStudentIds,
  summarizeAttendance,
  summarizeFees,
  todayLessons,
  type SelfIdentity,
} from "@/lib/self-record";

const identity = (overrides: Partial<SelfIdentity> = {}): SelfIdentity => ({
  personId: "person-1",
  studentId: null,
  guardianId: null,
  staffId: null,
  childStudentIds: [],
  ...overrides,
});

describe("self identity", () => {
  it("names student, guardian, staff and unlinked honestly", () => {
    expect(selfKind(identity({ studentId: "s1" }))).toBe("student");
    expect(selfKind(identity({ guardianId: "g1", childStudentIds: ["s1"] }))).toBe("guardian");
    expect(selfKind(identity({ staffId: "t1" }))).toBe("staff");
    expect(selfKind(identity())).toBe("unlinked");
    expect(selfKind(null)).toBe("unlinked");
  });

  it("shows only self or linked children, deduplicated", () => {
    expect(selfStudentIds(identity({ studentId: "s1", childStudentIds: ["s2"] }))).toEqual(["s1"]);
    expect(
      selfStudentIds(identity({ guardianId: "g1", childStudentIds: ["s1", "s1", "s2"] })),
    ).toEqual(["s1", "s2"]);
    expect(selfStudentIds(identity())).toEqual([]);
  });
});

describe("summaries", () => {
  it("counts attendance marks and ignores unmarked rows", () => {
    expect(
      summarizeAttendance([
        { status: "present" },
        { status: "present" },
        { status: "absent" },
        { status: "late" },
        { status: "excused" },
        { status: null },
      ]),
    ).toEqual({ present: 2, absent: 1, late: 1, excused: 1, total: 5 });
    expect(summarizeAttendance([]).total).toBe(0);
  });

  it("latest results are published-only, newest first, capped", () => {
    const assessments = [
      {
        id: "a1",
        title: "رياضيات",
        max_score: 20,
        assessment_date: "2026-12-20",
        status: "published",
      },
      { id: "a2", title: "عربي", max_score: 30, assessment_date: "2026-12-25", status: "approved" },
      {
        id: "a3",
        title: "علوم",
        max_score: 10,
        assessment_date: "2026-12-26",
        status: "published",
      },
    ];
    const scores = [
      { assessment_id: "a1", score: 18, status: "scored" },
      { assessment_id: "a2", score: 29, status: "scored" },
      { assessment_id: "a3", score: null, status: "absent" },
    ];
    expect(latestPublishedResults(scores, assessments)).toEqual([
      { assessmentId: "a1", title: "رياضيات", score: 18, maxScore: 20, date: "2026-12-20" },
    ]);
  });

  it("fees exclude drafts/cancelled and name the next due date", () => {
    expect(
      summarizeFees([
        { status: "issued", balance: 500, currency_code: "SDG", due_date: "2027-01-10" },
        { status: "partially_paid", balance: 250, currency_code: "SDG", due_date: "2027-01-05" },
        { status: "draft", balance: 999, currency_code: "SDG", due_date: "2026-12-01" },
        { status: "cancelled", balance: 999, currency_code: "SDG", due_date: "2026-12-01" },
        { status: "paid", balance: 0, currency_code: "SDG", due_date: "2026-12-01" },
      ]),
    ).toEqual({
      invoiceCount: 3,
      outstanding: 750,
      currency: "SDG",
      nextDueDate: "2027-01-05",
    });
    expect(summarizeFees([])).toEqual({
      invoiceCount: 0,
      outstanding: 0,
      currency: null,
      nextDueDate: null,
    });
  });

  it("today's lessons are active, same weekday, period order", () => {
    const entries = [
      {
        id: "e2",
        day_of_week: 0,
        period: 2,
        subject_id: "math",
        starts_at: "09:00:00",
        ends_at: "09:45:00",
        status: "active",
      },
      {
        id: "e1",
        day_of_week: 0,
        period: 1,
        subject_id: "arabic",
        starts_at: "08:00:00",
        ends_at: "08:45:00",
        status: "active",
      },
      {
        id: "e3",
        day_of_week: 1,
        period: 1,
        subject_id: "science",
        starts_at: null,
        ends_at: null,
        status: "active",
      },
      {
        id: "e4",
        day_of_week: 0,
        period: 3,
        subject_id: "old",
        starts_at: null,
        ends_at: null,
        status: "archived",
      },
    ];
    expect(todayLessons(entries, 0).map((l) => l.id)).toEqual(["e1", "e2"]);
    expect(todayLessons(entries, 5)).toEqual([]);
  });
});

function notification(
  id: string,
  kind: string,
  overrides: Partial<AppNotification> = {},
): AppNotification {
  return {
    id,
    organization_id: "org-1",
    branch_id: null,
    audience: "organization",
    kind,
    severity: "info",
    title_ar: `عنوان ${id}`,
    title_en: `Title ${id}`,
    body_ar: null,
    body_en: null,
    entity_type: "student",
    entity_id: `entity-${id}`,
    link_path: null,
    read_at: null,
    archived_at: null,
    // 05:00 Africa/Khartoum, before the 07:00 digest slot.
    created_at: "2026-12-27T03:00:00.000Z",
    ...overrides,
  };
}

// 10:00 Africa/Khartoum.
const MORNING = new Date("2026-12-27T08:00:00.000Z");

describe("grouped notification view", () => {
  it("urgent absence surfaces first; the rest becomes one Arabic summary card", () => {
    const view = buildNotificationDigestView(
      [
        notification("fee", "invoice_due"),
        notification("absent", "attendance_absence", { severity: "warning" }),
        notification("news", "announcement"),
      ],
      MORNING,
      "ar",
    );
    expect(view.immediate.map((n) => n.id)).toEqual(["absent"]);
    expect(view.digest?.summary).toContain("تحديث");
    expect(view.digest?.total).toBe(2);
    expect(view.digest?.groups.map((g) => g.label)).toEqual(["رسوم", "إعلان"]);
    expect(view.rest).toEqual([]);
  });

  it("not-yet-due updates wait behind one honest next-summary line", () => {
    const view = buildNotificationDigestView(
      [
        notification("fee", "invoice_due", {
          // 08:00 local: after the 07:00 slot, before 13:00.
          created_at: "2026-12-27T06:00:00.000Z",
        }),
      ],
      MORNING,
      "ar",
    );
    expect(view.immediate).toEqual([]);
    expect(view.digest).toBeNull();
    expect(view.waitingCount).toBe(1);
    expect(view.nextDigestAt).toBe("2026-12-27T11:00:00.000Z"); // 13:00 Khartoum
    expect(formatDigestTime(view.nextDigestAt as string, "en")).toBe("13:00");
    // Held behind the line, not listed as a plain row.
    expect(view.rest).toEqual([]);
  });

  it("read rows stay in the plain list; duplicates are not hidden", () => {
    const view = buildNotificationDigestView(
      [
        notification("old", "announcement", { read_at: "2026-12-27T07:00:00.000Z" }),
        notification("dup-a", "invoice_due", { entity_id: "inv-1", title_ar: "فاتورة" }),
        notification("dup-b", "invoice_due", {
          entity_id: "inv-1",
          title_ar: "فاتورة",
          created_at: "2026-12-27T03:30:00.000Z",
        }),
      ],
      MORNING,
      "ar",
    );
    expect(view.rest.map((n) => n.id)).toContain("old");
    // One twin is grouped in the digest, the suppressed twin stays visible.
    const grouped = view.digest?.groups.flatMap((g) => g.items.map((i) => i.id)) ?? [];
    expect([...grouped, ...view.rest.map((n) => n.id)].sort()).toEqual(["dup-a", "dup-b", "old"]);
  });

  it("empty input is an empty view, not an invented summary", () => {
    expect(buildNotificationDigestView([], MORNING, "ar")).toEqual({
      immediate: [],
      digest: null,
      nextDigestAt: null,
      waitingCount: 0,
      rest: [],
    });
  });
});
