import { describe, expect, it } from "vitest";

import {
  daysUntil,
  deltaPercent,
  initials,
  latest,
  seriesDelta,
  sharePercent,
  upcoming,
} from "@/lib/dashboard";

describe("dashboard display derivations", () => {
  it("computes signed delta percentages and hides meaningless ones", () => {
    expect(deltaPercent(15, 10)).toBe(50);
    expect(deltaPercent(5, 10)).toBe(-50);
    expect(deltaPercent(0, 0)).toBe(0);
    expect(deltaPercent(3, 0)).toBeNull();
    expect(deltaPercent(Number.NaN, 1)).toBeNull();
  });

  it("compares the last two growth points only", () => {
    expect(seriesDelta([{ count: 2 }, { count: 4 }, { count: 6 }])).toBe(50);
    expect(seriesDelta([{ count: 4 }])).toBeNull();
    expect(seriesDelta([])).toBeNull();
  });

  it("clamps shares into 0–100 and treats empty totals as zero", () => {
    expect(sharePercent(1, 4)).toBe(25);
    expect(sharePercent(9, 4)).toBe(100);
    expect(sharePercent(-1, 4)).toBe(0);
    expect(sharePercent(1, 0)).toBe(0);
  });

  it("counts whole days to a deadline from start of day", () => {
    const now = new Date(2026, 11, 24, 23, 30);
    expect(daysUntil("2026-12-24T01:00:00", now)).toBe(0);
    expect(daysUntil("2026-12-31T01:00:00", now)).toBe(7);
    expect(daysUntil("2026-12-20T01:00:00", now)).toBe(-4);
    expect(daysUntil("not-a-date", now)).toBeNull();
    expect(daysUntil(null, now)).toBeNull();
  });

  it("lists soonest upcoming deadlines and drops past or dateless rows", () => {
    const now = new Date(2026, 11, 24, 12, 0);
    const rows = [
      { id: "later", end: "2027-02-01" },
      { id: "past", end: "2026-12-01" },
      { id: "soon", end: "2026-12-27" },
      { id: "none", end: null },
    ];
    expect(upcoming(rows, (r) => r.end, 5, now).map((e) => e.item.id)).toEqual(["soon", "later"]);
    expect(upcoming(rows, (r) => r.end, 1, now)).toHaveLength(1);
  });

  it("orders latest additions newest first without mutating input", () => {
    const rows = [
      { id: "old", at: "2026-01-01" },
      { id: "new", at: "2026-12-01" },
      { id: "mid", at: "2026-06-01" },
    ];
    expect(latest(rows, (r) => r.at, 2).map((r) => r.id)).toEqual(["new", "mid"]);
    expect(rows.map((r) => r.id)).toEqual(["old", "new", "mid"]);
  });

  it("builds avatar initials for Arabic and Latin names", () => {
    expect(initials("مدرسة النور")).toBe("ما");
    expect(initials("one school")).toBe("OS");
    expect(initials("  ")).toBe("؟");
  });
});

describe("dashboard locale plurals", () => {
  it("uses Arabic plural forms for days and attention counts", async () => {
    const { createInstance } = await import("i18next");
    const { ar } = await import("@/locales/ar");
    const { en } = await import("@/locales/en");
    const i18n = createInstance();
    await i18n.init({
      resources: { ar: { translation: ar }, en: { translation: en } },
      lng: "ar",
      interpolation: { escapeValue: false },
    });
    expect(i18n.t("dash.renewsInDays", { count: 2 })).toBe("بعد يومين");
    expect(i18n.t("dash.renewsInDays", { count: 5 })).toBe("بعد 5 أيام");
    expect(i18n.t("dash.renewsInDays", { count: 15 })).toBe("بعد 15 يوماً");
    expect(i18n.t("dash.renewsInDays", { count: 100 })).toBe("بعد 100 يوم");
    expect(i18n.t("dash.attentionPastDue", { count: 1 })).toBe("اشتراك واحد متأخر السداد.");
    expect(i18n.t("dash.attentionPastDue", { count: 2 })).toBe("اشتراكان متأخرا السداد.");
    expect(i18n.t("dash.attentionPastDue", { count: 4 })).toBe("4 اشتراكات متأخرة السداد.");
    await i18n.changeLanguage("en");
    expect(i18n.t("dash.renewsInDays", { count: 1 })).toBe("Ends tomorrow");
    expect(i18n.t("dash.attentionPastDue", { count: 1 })).toBe("1 subscription is past due.");
    expect(i18n.t("dash.attentionPastDue", { count: 3 })).toBe("3 subscriptions are past due.");
  });
});
