// Salvaged PR #20 report UI, notebook-adapted: per-row percent bar with an
// honest missing state, and the banded distribution sheet. jsdom only.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DistributionChart, PercentBar } from "@/components/app/report-ui";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

describe("PercentBar", () => {
  it("is a real progressbar named for the row, matching the visible percent", () => {
    render(<PercentBar value={87.5} label="المعدل ٪ — أحمد" />);
    const bar = screen.getByRole("progressbar", { name: "المعدل ٪ — أحمد" });
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("88");
    expect(bar.getAttribute("aria-valuetext")).toBe("87.5%");
    expect(screen.getByText("87.5%")).toBeTruthy();
  });

  it("uses the caller's locale formatter for visible and announced text", () => {
    render(<PercentBar value={40} label="Average — Sara" formatPercent={(v) => `${v} بالمئة`} />);
    const bar = screen.getByRole("progressbar", { name: "Average — Sara" });
    expect(bar.getAttribute("aria-valuetext")).toBe("40 بالمئة");
    expect(screen.getByText("40 بالمئة")).toBeTruthy();
  });

  it("renders a missing value as — with no invented progressbar", () => {
    for (const value of [null, Number.NaN, Number.POSITIVE_INFINITY, 101, -1]) {
      const { container, unmount } = render(<PercentBar value={value} label="المعدل — خالد" />);
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(container.textContent).toContain("المعدل — خالد: —");
      expect(container.textContent).toContain("—");
      unmount();
    }
  });

  it("inks by threshold in notebook tokens: success, chalkboard, stamp", () => {
    const { container, rerender } = render(<PercentBar value={90} label="a" />);
    expect(container.querySelector(".bg-success")).toBeTruthy();
    rerender(<PercentBar value={60} label="a" />);
    expect(container.querySelector(".bg-primary")).toBeTruthy();
    rerender(<PercentBar value={30} label="a" />);
    expect(container.querySelector(".bg-stamp")).toBeTruthy();
  });
});

describe("DistributionChart", () => {
  it("shows every band as real text: range, count and share", () => {
    render(
      <DistributionChart
        title="توزيع المعدلات"
        emptyLabel="لا معدلات صالحة بعد لعرض التوزيع."
        values={[95, 90, 89.5, 70, 55, 20, null]}
      />,
    );
    expect(screen.getByRole("region", { name: "توزيع المعدلات" })).toBeTruthy();
    for (const label of ["90–100", "80–<90", "65–<80", "50–<65", "0–<50"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText(/33%/)).toBeTruthy();
    expect(screen.queryByText("لا معدلات صالحة بعد لعرض التوزيع.")).toBeNull();
  });

  it("shows the empty state instead of five all-zero bands", () => {
    render(
      <DistributionChart
        title="Average distribution"
        emptyLabel="No valid averages yet to show a distribution."
        values={[null, Number.NaN]}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "No valid averages yet to show a distribution.",
    );
    expect(screen.queryByText("90–100")).toBeNull();
  });

  it("wears the notebook sheet, ledger margin and double rule", () => {
    const { container } = render(
      <DistributionChart title="توزيع المعدلات" emptyLabel="فارغ" values={[95]} />,
    );
    const section = container.querySelector("section");
    expect(section?.className).toContain("notebook-surface");
    expect(section?.className).toContain("ledger-margin");
    expect(container.querySelector(".double-rule")).toBeTruthy();
    // Best band inked success green, worst band stamp red.
    expect(container.querySelector(".bg-success")).toBeTruthy();
    expect(container.querySelector(".bg-stamp")).toBeTruthy();
  });

  it("has complete Arabic and English distribution strings", () => {
    expect(ar.grades.distribution).toBe("توزيع المعدلات");
    expect(ar.grades.distributionEmpty).toContain("لا معدلات");
    expect(en.grades.distribution).toBe("Average distribution");
    expect(en.grades.distributionEmpty).toContain("No valid averages");
  });
});
