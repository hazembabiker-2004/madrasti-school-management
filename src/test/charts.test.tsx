import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CategoryBars, DonutChart, KpiCard, SemanticProgress } from "@/components/app/charts";
import "@/lib/i18n";

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("KpiCard delta", () => {
  it("shows a signed locale percent and a screen-reader direction", () => {
    render(
      <KpiCard
        label="المحصّل"
        value="150"
        locale="en"
        delta={{ current: 150, previous: 100, label: "vs last month" }}
      />,
    );
    expect(screen.getByText("+50%")).toBeInTheDocument();
    expect(screen.getByText(/ارتفع بنسبة/)).toBeInTheDocument();
  });

  it("hides the delta when there is no baseline", () => {
    render(
      <KpiCard
        label="المحصّل"
        value="150"
        locale="en"
        delta={{ current: 150, previous: 0, label: "vs last month" }}
      />,
    );
    expect(screen.queryByText(/vs last month/)).not.toBeInTheDocument();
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
    // Largest-remainder shares: 34 + 33 + 33 = 100 (legend + sr-only list).
    expect(screen.getAllByText("34%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("33%").length).toBeGreaterThan(0);
  });

  it("renders an explicit empty state for all-zero data", () => {
    render(
      <DonutChart
        title="توزيع التحصيل"
        formatValue={(v) => String(v)}
        data={[{ label: "A", value: 0 }]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("لا بيانات");
  });
});

describe("CategoryBars", () => {
  it("renders an explicit empty state instead of a blank axis", { timeout: 20_000 }, () => {
    render(<CategoryBars title="الحالات" formatValue={(v) => String(v)} data={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("لا بيانات");
  });
});

describe("SemanticProgress", () => {
  it("clamps percent and picks the success tone at high values", () => {
    render(<SemanticProgress label="نسبة التحصيل" percent={140} valueText="100%" />);
    const bar = screen.getByRole("progressbar", { name: "نسبة التحصيل" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveAttribute("data-tone", "success");
  });

  it("picks the destructive tone at low values", () => {
    render(<SemanticProgress label="نسبة التحصيل" percent={10} valueText="10%" />);
    expect(screen.getByRole("progressbar", { name: "نسبة التحصيل" })).toHaveAttribute(
      "data-tone",
      "destructive",
    );
  });
});
