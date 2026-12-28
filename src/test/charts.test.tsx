// Salvaged PR #59 data-visualisation kit, notebook-adapted: stamped KPI
// delta against a real previous period only, donut shares summing to 100,
// RTL category bars, semantic progress in register ink. jsdom only.
import { readFileSync, readdirSync } from "node:fs";

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CategoryBars, DonutChart, KpiCard, SemanticProgress } from "@/components/app/charts";
import { Progress } from "@/components/ui/progress";
import i18n from "@/lib/i18n";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks;
// report a real size so charts render instead of warning about 0x0.
globalThis.ResizeObserver ??= class implements ResizeObserver {
  constructor(private callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [
        {
          target,
          contentRect: { width: 400, height: 300 } as DOMRectReadOnly,
        } as ResizeObserverEntry,
      ],
      this,
    );
  }
  unobserve() {}
  disconnect() {}
};

const setLanguage = async (lng: "ar" | "en") => {
  await act(async () => {
    await i18n.changeLanguage(lng);
  });
};

beforeEach(async () => {
  await setLanguage("ar");
});

afterEach(async () => {
  await setLanguage("ar");
});

// Pages split for the file-size standard (docs/clean-code-standard.md)
// keep their container in the route and move tabs/dialogs to
// src/components/org/<page>/; source assertions read both together so
// they keep pinning the whole page surface, wherever a chunk now lives.
const SPLIT_PAGES = new Set([
  "academics",
  "attendance",
  "fees",
  "grades",
  "registration",
  "students",
  "timetable",
  "users",
]);
const readPageSource = (path: string): string => {
  const base = readFileSync(path, "utf8");
  const page = /^src\/routes\/org\/(\w+)\.tsx$/.exec(path)?.[1];
  if (!page || !SPLIT_PAGES.has(page)) return base;
  const dir = `src/components/org/${page}`;
  const parts = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"));
  return [base, ...parts].join("\n");
};

describe("KpiCard delta", () => {
  it("shows a signed locale percent and a screen-reader direction", () => {
    render(
      <KpiCard
        label="المحصّل"
        value="150"
        locale="en"
        delta={{ current: 150, previous: 100, label: "this month vs last month" }}
      />,
    );
    expect(screen.getByText("+50%")).toBeInTheDocument();
    expect(screen.getByText(/ارتفع بنسبة/)).toBeInTheDocument();
  });

  it("keeps Latin digits in Arabic percents, like the rest of the register", () => {
    render(
      <KpiCard
        label="المحصّل"
        value="150"
        locale="ar"
        delta={{ current: 150, previous: 100, label: "هذا الشهر مقارنة بالشهر الماضي" }}
      />,
    );
    expect(screen.getByText(/\+50/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[٠-٩]/);
  });

  it("hides the delta when there is no real baseline", () => {
    render(
      <KpiCard
        label="المحصّل"
        value="150"
        locale="en"
        delta={{ current: 150, previous: 0, label: "this month vs last month" }}
      />,
    );
    expect(screen.queryByText(/vs last month/)).not.toBeInTheDocument();
  });

  it("renders no delta at all when the caller has no previous period", () => {
    render(<KpiCard label="المحصّل" value="150" hint="فاتورة مسددة" />);
    expect(screen.queryByText(/مقارنة/)).not.toBeInTheDocument();
    expect(screen.getByText("فاتورة مسددة")).toBeInTheDocument();
  });

  it("pills an inverted decrease as good news", () => {
    const { container } = render(
      <KpiCard
        label="المتأخر"
        value="80"
        locale="en"
        delta={{ current: 80, previous: 100, label: "this month vs last month", invert: true }}
      />,
    );
    expect(screen.getByText("-20%")).toBeInTheDocument();
    expect(container.querySelector(".rounded-full.bg-card.text-success")).not.toBeNull();
  });
});

describe("DonutChart", () => {
  it("renders a legend whose shares sum to 100", { timeout: 20_000 }, () => {
    render(
      <DonutChart
        title="توزيع التحصيل"
        locale="en"
        formatValue={(v) => String(v)}
        data={[
          { label: "A", value: 1, tone: "success" },
          { label: "B", value: 1, tone: "warning" },
          { label: "C", value: 1, tone: "destructive" },
        ]}
      />,
    );
    // Largest-remainder shares: 34 + 33 + 33 = 100.
    expect(screen.getAllByText("34%")).toHaveLength(1);
    expect(screen.getAllByText("33%")).toHaveLength(2);
  });

  it("renders an explicit empty state for all-zero data", () => {
    render(
      <DonutChart
        title="توزيع التحصيل"
        formatValue={(v) => String(v)}
        data={[{ label: "A", value: 0 }]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(ar.dataviz.empty);
  });
});

describe("CategoryBars", () => {
  it("renders an explicit empty state instead of a blank axis", { timeout: 20_000 }, () => {
    render(<CategoryBars title="الحالات" formatValue={(v) => String(v)} data={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent(ar.dataviz.empty);
  });

  it("repeats every value in a visible list, never colour alone", { timeout: 20_000 }, () => {
    render(
      <CategoryBars
        title="الفواتير حسب الحالة"
        formatValue={(v) => String(v)}
        data={[
          { label: "مسددة", value: 7, tone: "success" },
          { label: "متأخرة", value: 3, tone: "destructive" },
        ]}
      />,
    );
    // Axis ticks repeat the labels; the visible list repeats label + value.
    expect(screen.getAllByText("مسددة").length).toBeGreaterThan(1);
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    expect(screen.getAllByText("متأخرة").length).toBeGreaterThan(1);
    expect(screen.getAllByText("3").length).toBeGreaterThan(0);
  });
});

describe("SemanticProgress and Progress tones", () => {
  it("clamps percent and picks the success tone at high values", () => {
    render(<SemanticProgress label="نسبة التحصيل" percent={140} valueText="100%" />);
    const bar = screen.getByRole("progressbar", { name: "نسبة التحصيل" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveAttribute("data-tone", "success");
  });

  it("picks the stamp tone at low values and brass in between", () => {
    const { rerender } = render(
      <SemanticProgress label="نسبة التحصيل" percent={10} valueText="10%" />,
    );
    expect(screen.getByRole("progressbar", { name: "نسبة التحصيل" })).toHaveAttribute(
      "data-tone",
      "destructive",
    );
    rerender(<SemanticProgress label="نسبة التحصيل" percent={55} valueText="55%" />);
    const bar = screen.getByRole("progressbar", { name: "نسبة التحصيل" });
    expect(bar).toHaveAttribute("data-tone", "warning");
    // Warning fills with brass ink, never the pale warning ground.
    expect(bar.firstElementChild).toHaveClass("bg-brass");
  });

  it("grows from the inline-start edge by width, with no LTR translate trick", () => {
    render(<Progress value={40} aria-label="اكتمال التسجيل" />);
    const bar = screen.getByRole("progressbar", { name: "اكتمال التسجيل" });
    expect(bar).toHaveClass("flex");
    const indicator = bar.firstElementChild as HTMLElement;
    expect(indicator.style.width).toBe("40%");
    expect(indicator.style.transform).toBe("");
  });
});

describe("notebook skin and locale parity", () => {
  it("keeps dataviz and finance chart keys identical in Arabic and English", () => {
    expect(Object.keys(ar.dataviz).sort()).toEqual(Object.keys(en.dataviz).sort());
    expect(Object.keys(ar.finance.charts).sort()).toEqual(Object.keys(en.finance.charts).sort());
  });

  it("inks the kit with pictured pastel patterns, never gradients", () => {
    const charts = readFileSync("src/components/app/charts.tsx", "utf8");
    expect(charts).toContain("notebook-surface");
    expect(charts).toContain("bg-chip-");
    expect(charts).toContain("font-display");
    expect(charts).toContain("double-rule");
    expect(charts).not.toContain("rounded-3xl");
    expect(charts).not.toContain("bg-gradient");
    expect(charts).toContain("shadow-[var(--shadow-card)]"); // one paper shadow
    // Warning/info never resolve to the pale ground or the stamp series.
    expect(charts).not.toContain("var(--warning)");
    const fees = readPageSource("src/routes/org/fees.tsx");
    expect(fees).toContain("KpiCard");
    expect(fees).toContain("DonutChart");
    expect(fees).toContain("CategoryBars");
    expect(fees).toContain("SemanticProgress");
  });
});
