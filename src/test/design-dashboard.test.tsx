// Salvaged PR #16 dashboard kit, notebook-adapted: pure display
// derivations over already-loaded rows, an attention queue that says
// all-clear instead of vanishing, and register-ink surfaces with no
// bubble cards or tinted chips. jsdom only.
import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AttentionQueue, QuickActions, UpcomingList } from "@/components/app/dashboard-ui";
import {
  deltaPercent,
  formatPercent,
  initials,
  latest,
  seriesDelta,
  sharePercent,
  upcoming,
} from "@/lib/dashboard";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

describe("dashboard display derivations", () => {
  it("computes signed delta percentages and hides meaningless baselines", () => {
    expect(deltaPercent(15, 10)).toBe(50);
    expect(deltaPercent(5, 10)).toBe(-50);
    // No baseline, no delta — even 0 vs 0 invents no comparison, matching
    // the KpiCard stamp that shares this implementation.
    expect(deltaPercent(0, 0)).toBeNull();
    expect(deltaPercent(3, 0)).toBeNull();
    expect(deltaPercent(Number.NaN, 1)).toBeNull();
    expect(deltaPercent(1, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("compares the last two growth points only", () => {
    expect(seriesDelta([{ count: 2 }, { count: 4 }, { count: 6 }])).toBe(50);
    expect(seriesDelta([{ count: 4 }, { count: 0 }])).toBe(-100);
    expect(seriesDelta([{ count: 4 }])).toBeNull();
    expect(seriesDelta([])).toBeNull();
  });

  it("clamps shares into 0–100 and treats empty totals as zero", () => {
    expect(sharePercent(1, 4)).toBe(25);
    expect(sharePercent(9, 4)).toBe(100);
    expect(sharePercent(-1, 4)).toBe(0);
    expect(sharePercent(1, 0)).toBe(0);
    expect(sharePercent(Number.NaN, 4)).toBe(0);
  });

  it("formats percents with Latin digits in Arabic and keeps delta signs", () => {
    expect(formatPercent(50, "ar", true)).toContain("50");
    expect(formatPercent(50, "ar", true)).toContain("+");
    expect(formatPercent(-25, "en", true)).toContain("25");
    expect(formatPercent(0, "en", true)).not.toContain("+");
  });

  it("lists soonest upcoming deadlines and drops past or dateless rows", () => {
    const today = new Date(Date.UTC(2026, 11, 24, 12, 0));
    const rows = [
      { id: "later", end: "2027-02-01" },
      { id: "past", end: "2026-12-01" },
      { id: "soon", end: "2026-12-27" },
      { id: "today", end: "2026-12-24" },
      { id: "none", end: null },
      { id: "junk", end: "not-a-date" },
    ];
    expect(upcoming(rows, (r) => r.end, 5, today).map((e) => [e.item.id, e.days])).toEqual([
      ["today", 0],
      ["soon", 3],
      ["later", 39],
    ]);
    expect(upcoming(rows, (r) => r.end, 1, today)).toHaveLength(1);
    expect(upcoming(rows, (r) => r.end, 0, today)).toHaveLength(0);
  });

  it("orders latest additions newest first without mutating input", () => {
    const rows = [
      { id: "old", at: "2026-01-01" },
      { id: "new", at: "2026-12-01" },
      { id: "mid", at: "2026-06-01" },
      { id: "none", at: null },
    ];
    expect(latest(rows, (r) => r.at, 2).map((r) => r.id)).toEqual(["new", "mid"]);
    expect(rows.map((r) => r.id)).toEqual(["old", "new", "mid", "none"]);
  });

  it("builds register initials for Arabic and Latin names", () => {
    expect(initials("مدرسة النور")).toBe("ما");
    expect(initials("one school")).toBe("OS");
    expect(initials("مدرسة")).toBe("م");
    expect(initials("  ")).toBe("؟");
  });
});

describe("dashboard surfaces", () => {
  it("renders an explicit all-clear entry when the queue is empty", () => {
    render(
      <AttentionQueue
        title="يحتاج انتباهك"
        items={[]}
        allClearTitle="لا شيء يحتاج انتباهك"
        allClearHint="كل شيء على ما يرام."
      />,
    );
    expect(screen.getByText("لا شيء يحتاج انتباهك")).toBeTruthy();
    expect(screen.getByText("كل شيء على ما يرام.")).toBeTruthy();
  });

  it("scopes the home all-clear to setup, the only state its queue checks", () => {
    // The home queue is built from needs_setup alone; account and
    // membership states are shown on their own tiles below it. The
    // all-clear must not claim they are in order — a suspended
    // membership would read that claim directly above its own badge.
    const home = readFileSync("src/routes/dashboard.tsx", "utf8");
    expect(home).toContain("data.needs_setup");
    expect(home).toContain('t("dashboard.allClearTitle")');
    expect(home).toContain('t("dashboard.allClearHint")');
    for (const [locale, overclaim] of [
      [ar.dashboard, "على ما يرام"],
      [en.dashboard, "in order"],
    ] as const) {
      expect(locale.allClearTitle).not.toContain(overclaim);
      expect(locale.allClearHint).not.toContain(overclaim);
    }
    render(
      <AttentionQueue
        title={ar.dashboard.needsAttention}
        items={[]}
        allClearTitle={ar.dashboard.allClearTitle}
        allClearHint={ar.dashboard.allClearHint}
      />,
    );
    expect(screen.getByText("إعداد المنصة مكتمل")).toBeTruthy();
    expect(screen.getByText("مدير المنصة مُعيَّن ولا خطوة إعداد معلّقة.")).toBeTruthy();
    expect(screen.queryByText(/على ما يرام/)).toBeNull();
  });

  it("renders the empty note instead of inventing upcoming deadlines", () => {
    render(
      <UpcomingList
        title="اشتراكات تنتهي قريباً"
        rows={[]}
        emptyTitle="لا انتهاءات قريبة"
        emptyHint="لا اشتراكات سارية تنتهي قريباً."
      />,
    );
    expect(screen.getByText("لا انتهاءات قريبة")).toBeTruthy();
  });

  it("renders no quick-action sheet when there is nothing to offer", () => {
    const { container } = render(<QuickActions title="إجراءات سريعة" actions={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("carries notebook patterns without the old generic skin", () => {
    const source = readFileSync("src/components/app/dashboard-ui.tsx", "utf8");
    expect(source).toContain("notebook-surface");
    expect(source).toContain("ledger-margin");
    expect(source).toContain("stamp-outline");
    expect(source).toContain("text-brass");
    expect(source).toContain("text-stamp");
    expect(source).not.toContain("rounded-3xl");
    expect(source).not.toContain("rounded-2xl");
    expect(source).not.toContain("bg-accent");
    expect(source).not.toContain("emerald-");
    expect(source).not.toContain("bg-gradient");
    expect(source).not.toContain("shadow-[var(--shadow-card)]");
    expect(source).not.toContain("tracking-tight");
  });

  it("wires the three homes to the salvaged kit with real derivations", () => {
    const platform = readFileSync("src/routes/platform/index.tsx", "utf8");
    expect(platform).toContain("AttentionQueue");
    expect(platform).toContain("UpcomingList");
    expect(platform).toContain("seriesDelta");
    const org = readFileSync("src/routes/org/index.tsx", "utf8");
    expect(org).toContain("QuickActions");
    expect(org).toContain("sharePercent");
    const home = readFileSync("src/routes/dashboard.tsx", "utf8");
    expect(home).toContain("AttentionQueue");
    expect(home).toContain("QuickActions");
  });
});
