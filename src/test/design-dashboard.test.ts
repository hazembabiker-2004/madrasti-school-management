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
