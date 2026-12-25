import { describe, expect, it } from "vitest";

import { errorKey } from "@/lib/errors";
import {
  assertCompleteReportExport,
  badgeLabel,
  isUnread,
  matchPages,
  normalizeSearchText,
  notificationTitle,
  rankHits,
  reportCsv,
  reportTotals,
  SEARCH_PAGES,
  unreadCount,
  isBroadcastDirty,
  validateBroadcast,
  validateReportRange,
  type AppNotification,
  type SearchHit,
} from "@/lib/notifications";

const notification = (patch: Partial<AppNotification>): AppNotification => ({
  id: "n1",
  organization_id: "org",
  branch_id: null,
  audience: "organization",
  kind: "announcement",
  severity: "info",
  title_ar: "عنوان",
  title_en: "Title",
  body_ar: null,
  body_en: null,
  entity_type: null,
  entity_id: null,
  link_path: null,
  read_at: null,
  archived_at: null,
  created_at: "2026-12-24T00:00:00Z",
  ...patch,
});

const hit = (patch: Partial<SearchHit>): SearchHit => ({
  kind: "student",
  id: "s1",
  organization_id: "org",
  branch_id: "br1",
  title: "طالب أول",
  subtitle: "",
  link_path: "/org/students",
  ...patch,
});

describe("phase 12 notifications logic", () => {
  it("counts only unread, unarchived notifications", () => {
    const rows = [
      notification({ id: "a" }),
      notification({ id: "b", read_at: "2026-12-24T01:00:00Z" }),
      notification({ id: "c", archived_at: "2026-12-24T01:00:00Z" }),
    ];
    expect(unreadCount(rows)).toBe(1);
    expect(isUnread(rows[0]!)).toBe(true);
    expect(isUnread(rows[2]!)).toBe(false);
  });

  it("caps the bell badge and picks the localized title", () => {
    expect(badgeLabel(0)).toBe("");
    expect(badgeLabel(7)).toBe("7");
    expect(badgeLabel(150)).toBe("99+");
    expect(notificationTitle(notification({}), "ar")).toBe("عنوان");
    expect(notificationTitle(notification({}), "en")).toBe("Title");
  });

  it("validates broadcasts like the RPC", () => {
    const base = {
      audience: "organization" as const,
      branchId: "",
      titleAr: "إعلان",
      titleEn: "Announcement",
      bodyAr: "",
      bodyEn: "",
      severity: "info" as const,
    };
    expect(validateBroadcast(base)).toBeNull();
    expect(validateBroadcast({ ...base, audience: "branch" })).toBe("branchRequired");
    expect(validateBroadcast({ ...base, titleAr: "x" })).toBe("titleAr");
    expect(validateBroadcast({ ...base, bodyEn: "x".repeat(601) })).toBe("bodyTooLong");
  });

  it("tracks broadcast draft dirtiness for the guard", () => {
    const empty = {
      audience: "organization" as const,
      branchId: "",
      titleAr: "",
      titleEn: "",
      bodyAr: "",
      bodyEn: "",
      severity: "info" as const,
    };
    expect(isBroadcastDirty(empty)).toBe(false);
    expect(isBroadcastDirty({ ...empty, titleAr: "إعلان" })).toBe(true);
    expect(isBroadcastDirty({ ...empty, severity: "warning" })).toBe(true);
  });
});

describe("phase 12 global search logic", () => {
  it("normalizes Arabic variants for matching", () => {
    expect(normalizeSearchText("الإشعارات")).toBe("الاشعارات");
    expect(normalizeSearchText("مدرسة")).toBe("مدرسه");
  });

  it("matches pages only within held permissions", () => {
    const labels = new Map(SEARCH_PAGES.map((page) => [page.to, page.to]));
    const none = matchPages("fees", labels, () => false, true);
    expect(none).toEqual([]);
    const finance = matchPages("fees", labels, (perm) => perm === "finance.view", true);
    expect(finance.map((h) => h.link_path)).toContain("/org/fees");
    const noOrg = matchPages("students", labels, () => true, false);
    expect(noOrg).toEqual([]);
  });

  it("ranks prefix matches and people before pages", () => {
    const ranked = rankHits(
      [
        hit({ kind: "page", id: "/org/students", title: "الطلاب" }),
        hit({ kind: "staff", id: "t1", title: "طالبة معلمة" }),
        hit({ kind: "student", id: "s2", title: "أحمد طالب" }),
      ],
      "طالب",
    );
    expect(ranked.map((h) => h.id)).toEqual(["t1", "s2", "/org/students"]);
  });
});

describe("phase 12 reports logic", () => {
  it("validates the report range like the RPC", () => {
    expect(validateReportRange("2026-01-01", "2026-12-31")).toBeNull();
    expect(validateReportRange("", "2026-12-31")).toBe("rangeRequired");
    expect(validateReportRange("2026-12-31", "2026-01-01")).toBe("rangeInvalid");
    expect(validateReportRange("2020-01-01", "2026-01-02")).toBe("rangeTooWide");
  });

  it("totals numeric columns and ignores nulls", () => {
    const totals = reportTotals(
      [
        { branch_name: "أ", present: 10, absent: 2 },
        { branch_name: "ب", present: null, absent: 3 },
      ],
      ["branch_name", "present", "absent"],
    );
    expect(totals.get("present")).toBe(10);
    expect(totals.get("absent")).toBe(5);
    expect(totals.has("branch_name")).toBe(false);
  });

  it("exports RFC 4180 CSV with BOM and Arabic headers", () => {
    const csv = reportCsv(
      [{ branch_name: 'فرع "أ", الرئيسي', present: 5 }],
      ["branch_name", "present"],
      new Map([
        ["branch_name", "الفرع"],
        ["present", "حاضر"],
      ]),
    );
    expect(csv.startsWith("\uFEFFالفرع,حاضر\r\n")).toBe(true);
    expect(csv).toContain('"فرع ""أ"", الرئيسي",5');
  });

  it("refuses a partial or mismatched report export instead of downloading it", () => {
    const view = {
      kind: "attendance" as const,
      from: "2026-12-01",
      to: "2026-12-31",
      rows: [{ branch_name: "أ", present: 3 }],
    };
    const expected = { kind: "attendance" as const, from: "2026-12-01", to: "2026-12-31" };
    expect(() => assertCompleteReportExport(view, view, expected)).not.toThrow();
    // Truncated rows, wrong range, smuggled column, non-scalar cell.
    expect(() => assertCompleteReportExport(view, { ...view, rows: [] }, expected)).toThrow(
      "REPORT_EXPORT_INCOMPLETE",
    );
    expect(() => assertCompleteReportExport(view, { ...view, to: "2026-12-30" }, expected)).toThrow(
      "REPORT_EXPORT_INCOMPLETE",
    );
    expect(() =>
      assertCompleteReportExport(
        view,
        { ...view, rows: [{ branch_name: "أ", present: 3, secret: "x" }] },
        expected,
      ),
    ).toThrow("REPORT_EXPORT_INCOMPLETE");
    expect(() =>
      assertCompleteReportExport(
        view,
        { ...view, rows: [{ branch_name: "أ", present: Number.NaN }] },
        expected,
      ),
    ).toThrow("REPORT_EXPORT_INCOMPLETE");
  });

  it("maps phase-12 backend errors to translation keys", () => {
    expect(errorKey({ message: "INVALID_NOTIFICATION" })).toBe("errors.INVALID_NOTIFICATION");
    expect(errorKey({ message: "INVALID_REPORT_RANGE" })).toBe("errors.INVALID_REPORT_RANGE");
    expect(errorKey({ message: "NOTIFICATION_NOT_FOUND" })).toBe("errors.NOTIFICATION_NOT_FOUND");
  });
});
