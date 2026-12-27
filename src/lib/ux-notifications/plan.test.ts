import { describe, expect, it } from "vitest";
import { categoryOf, classify } from "./classify";
import { planNotifications } from "./plan";
import { resolveNotificationSettings } from "./settings";
import { arabicUpdateCount, summarizeCountsAr } from "./summary";
import type { PlannableNotification } from "./types";

// Africa/Khartoum is UTC+2: 08:00Z is 10:00 at school, 20:00Z is 22:00.
const MORNING = new Date("2026-12-27T08:00:00.000Z"); // 10:00 local
const NIGHT = new Date("2026-12-27T20:00:00.000Z"); // 22:00 local, quiet

function n(
  id: string,
  kind: string,
  overrides: Partial<PlannableNotification> = {},
): PlannableNotification {
  return {
    id,
    kind,
    severity: "info",
    created_at: "2026-12-27T06:00:00.000Z", // 08:00 local, after the 07:00 slot
    title_ar: `عنوان ${id}`,
    entity_type: "student",
    entity_id: `entity-${id}`,
    read_at: null,
    archived_at: null,
    ...overrides,
  };
}

describe("classification", () => {
  it("maps real database kinds to categories", () => {
    expect(categoryOf("attendance_absence")).toBe("attendance");
    expect(categoryOf("invoice_overdue")).toBe("fees");
    expect(categoryOf("invoice_due")).toBe("fees");
    expect(categoryOf("grades_published")).toBe("grades");
    expect(categoryOf("announcement")).toBe("announcement");
    expect(categoryOf("invitation_received")).toBe("invitation");
    expect(categoryOf("timetable_changed")).toBe("timetable");
    expect(categoryOf("something_new")).toBe("general");
  });

  it("absence and danger are urgent; unknown kinds never interrupt alone", () => {
    const settings = resolveNotificationSettings();
    expect(classify(n("1", "attendance_absence", { severity: "warning" }), settings).priority).toBe(
      "urgent",
    );
    expect(classify(n("2", "announcement", { severity: "danger" }), settings).priority).toBe(
      "urgent",
    );
    expect(classify(n("3", "something_new"), settings).priority).toBe("normal");
    expect(classify(n("4", "invoice_overdue"), settings).priority).toBe("important");
    expect(classify(n("5", "announcement", { severity: "warning" }), settings).priority).toBe(
      "important",
    );
  });

  it("school kind overrides win over defaults", () => {
    const settings = resolveNotificationSettings({
      kindPriorityOverrides: { invoice_overdue: "urgent" },
    });
    expect(classify(n("1", "invoice_overdue"), settings).priority).toBe("urgent");
  });
});

describe("arabic summary", () => {
  it("reads exactly like the spec example", () => {
    const plan = planNotifications(
      [n("1", "attendance_absence"), n("2", "invoice_due"), n("3", "timetable_changed")],
      { now: MORNING },
    );
    expect(plan.pendingSummaryAr).toBe("٣ تحديثات: غياب، رسوم، جدول");
    expect(plan.pendingCount).toBe(3);
  });

  it("uses correct count grammar", () => {
    expect(arabicUpdateCount(0)).toBe("لا تحديثات جديدة");
    expect(arabicUpdateCount(1)).toBe("تحديث واحد");
    expect(arabicUpdateCount(2)).toBe("تحديثان");
    expect(arabicUpdateCount(5)).toBe("٥ تحديثات");
    expect(arabicUpdateCount(15)).toBe("١٥ تحديثاً");
    expect(summarizeCountsAr(new Map([["fees", 2]]))).toBe("تحديثان: رسوم ×٢");
  });
});

describe("immediate vs digest", () => {
  it("absence surfaces now; a routine announcement waits for the 13:00 slot", () => {
    const plan = planNotifications(
      [n("1", "attendance_absence", { severity: "warning" }), n("2", "announcement")],
      { now: MORNING },
    );
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["1"]);
    expect(plan.immediate[0]?.reason).toBe("urgent");
    expect(plan.digestDue).toBeNull();
    expect(plan.scheduled).toHaveLength(1);
    // 13:00 Khartoum = 11:00Z
    expect(plan.scheduled[0]?.releaseAt).toBe("2026-12-27T11:00:00.000Z");
    expect(plan.scheduled[0]?.summaryAr).toBe("تحديث واحد: إعلان");
  });

  it("digest is due once a slot has passed since the oldest item", () => {
    const plan = planNotifications(
      [n("1", "invoice_due", { created_at: "2026-12-27T04:30:00.000Z" })], // 06:30 local
      { now: MORNING },
    );
    expect(plan.digestDue?.total).toBe(1);
    expect(plan.digestDue?.groups[0]?.items[0]?.reason).toBe("digest-due");
    expect(plan.scheduled).toHaveLength(0);
  });

  it("a large digest becomes due early instead of flooding later", () => {
    const rows = Array.from({ length: 10 }, (_, i) => n(`a${i}`, "announcement"));
    const plan = planNotifications(rows, { now: MORNING });
    expect(plan.digestDue?.total).toBe(10);
    expect(plan.digestDue?.summaryAr).toBe("١٠ تحديثات: إعلان ×١٠");
  });

  it("stale items become due even when no slot has passed", () => {
    const plan = planNotifications(
      [n("1", "invoice_due", { created_at: "2026-12-26T06:00:00.000Z" })],
      {
        now: new Date("2026-12-27T04:00:00.000Z"), // 06:00 local, before the only slot
        settings: { digestTimes: ["07:00"], quietHours: { start: "00:00", end: "00:00" } },
      },
    );
    expect(plan.digestDue?.total).toBe(1);
  });

  it("scheduled release is the stale limit when it beats the next slot", () => {
    const plan = planNotifications(
      [n("1", "invoice_due", { created_at: "2026-12-26T21:00:00.000Z" })], // 23:00 local
      { now: MORNING, settings: { digestTimes: ["19:00"] } },
    );
    // Next slot 19:00 local, but 12h stale limit hits 09:00Z first.
    expect(plan.scheduled[0]?.releaseAt).toBe("2026-12-27T09:00:00.000Z");
  });

  it("caps visible items per group but keeps the true total", () => {
    const rows = Array.from({ length: 7 }, (_, i) => n(`a${i}`, "announcement"));
    const plan = planNotifications(rows, {
      now: MORNING,
      settings: { digestEarlyThreshold: 2, maxItemsPerGroup: 3 },
    });
    const group = plan.digestDue?.groups[0];
    expect(group?.total).toBe(7);
    expect(group?.items).toHaveLength(3);
    expect(group?.overflowCount).toBe(4);
  });
});

describe("quiet hours", () => {
  it("holds absence until 06:30, lets danger through, digests at 07:00", () => {
    const plan = planNotifications(
      [
        n("1", "attendance_absence", { severity: "warning" }),
        n("2", "announcement", { severity: "danger" }),
        n("3", "invoice_due"),
      ],
      { now: NIGHT },
    );
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["2"]);
    expect(plan.immediate[0]?.reason).toBe("danger-bypass");
    expect(plan.scheduled.map((b) => b.releaseAt)).toEqual([
      "2026-12-28T04:30:00.000Z", // 06:30 local: held absence
      "2026-12-28T05:00:00.000Z", // 07:00 local: morning digest
    ]);
    expect(plan.scheduled[0]?.groups[0]?.items[0]?.reason).toBe("quiet-hours");
  });

  it("school can opt into urgent bypass, or silence even danger", () => {
    const absence = [n("1", "attendance_absence", { severity: "warning" })];
    expect(
      planNotifications(absence, { now: NIGHT, settings: { quietHoursBypass: "urgent" } })
        .immediate,
    ).toHaveLength(1);
    const danger = [n("2", "announcement", { severity: "danger" })];
    expect(
      planNotifications(danger, { now: NIGHT, settings: { quietHoursBypass: "none" } }).immediate,
    ).toHaveLength(0);
  });

  it("start === end disables quiet hours", () => {
    const plan = planNotifications([n("1", "attendance_absence")], {
      now: NIGHT,
      settings: { quietHours: { start: "21:00", end: "21:00" } },
    });
    expect(plan.immediate).toHaveLength(1);
  });
});

describe("flood and duplicate control", () => {
  it("caps immediate surfaces; the excess arrives as one digest", () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      n(`s${i}`, "attendance_absence", { severity: "warning" }),
    );
    const plan = planNotifications(rows, { now: MORNING });
    expect(plan.immediate).toHaveLength(5);
    expect(plan.digestDue?.total).toBe(3);
    expect(plan.digestDue?.groups[0]?.items[0]?.reason).toBe("flood-cap");
    expect(plan.pendingCount).toBe(8);
  });

  it("dedupes by id and by kind+entity+title inside the window, newest wins", () => {
    const older = n("old", "attendance_absence", {
      entity_id: "student-1",
      title_ar: "غياب أحمد",
      created_at: "2026-12-27T05:00:00.000Z",
    });
    const newer = n("new", "attendance_absence", {
      entity_id: "student-1",
      title_ar: "غياب أحمد",
      created_at: "2026-12-27T06:00:00.000Z",
    });
    const plan = planNotifications([older, newer, newer], { now: MORNING });
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["new"]);
    expect(plan.suppressed).toHaveLength(2);
    expect(plan.suppressed.every((s) => s.reason === "duplicate")).toBe(true);
  });

  it("same fingerprint outside the dedupe window is a new event", () => {
    const rows = [
      n("d1", "attendance_absence", {
        entity_id: "student-1",
        title_ar: "غياب أحمد",
        created_at: "2026-12-25T06:00:00.000Z",
      }),
      n("d2", "attendance_absence", {
        entity_id: "student-1",
        title_ar: "غياب أحمد",
        created_at: "2026-12-27T06:00:00.000Z",
      }),
    ];
    expect(planNotifications(rows, { now: MORNING }).immediate).toHaveLength(2);
  });

  it("muted categories are suppressed, except danger", () => {
    const plan = planNotifications(
      [n("1", "invoice_due"), n("2", "invoice_overdue", { severity: "danger" })],
      { now: MORNING, settings: { mutedCategories: ["fees"] } },
    );
    expect(plan.suppressed).toEqual([{ id: "1", kind: "invoice_due", reason: "muted" }]);
    expect(plan.immediate.map((i) => i.notification.id)).toEqual(["2"]);
  });

  it("read and archived rows are excluded, not planned", () => {
    const plan = planNotifications(
      [
        n("1", "announcement", { read_at: "2026-12-27T07:00:00.000Z" }),
        n("2", "announcement", { archived_at: "2026-12-27T07:00:00.000Z" }),
        n("3", "announcement"),
      ],
      { now: MORNING },
    );
    expect(plan.excludedCount).toBe(2);
    expect(plan.pendingCount).toBe(1);
  });
});

describe("settings resolution", () => {
  it("falls back per-field on garbage and clamps numbers", () => {
    const settings = resolveNotificationSettings({
      timeZone: "Not/AZone",
      digestTimes: ["25:99", "bogus"],
      quietHours: { start: "9:05", end: "nope" },
      maxImmediatePerHour: 999,
      digestEarlyThreshold: Number.NaN,
      mutedCategories: ["fees", "fees"],
    });
    expect(settings.timeZone).toBe("Africa/Khartoum");
    expect(settings.digestTimes).toEqual(["07:00", "13:00", "19:00"]);
    expect(settings.quietHours).toEqual({ start: "09:05", end: "06:30" });
    expect(settings.maxImmediatePerHour).toBe(20);
    expect(settings.digestEarlyThreshold).toBe(10);
    expect(settings.mutedCategories).toEqual(["fees"]);
  });

  it("sorts and dedupes digest times", () => {
    const settings = resolveNotificationSettings({ digestTimes: ["19:00", "7:00", "19:00"] });
    expect(settings.digestTimes).toEqual(["07:00", "19:00"]);
  });
});
