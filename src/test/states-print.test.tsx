// Salvaged PR #57 surfaces, notebook-adapted: unified states (permission
// denied, guided empty, layout-shaped loading, first-run guide) and paper
// print components. jsdom + Testing Library only, no network.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as printModule from "@/components/app/print";
import { NoPrint, PrintButton, PrintFooter, PrintHeader, PrintOnly } from "@/components/app/print";
import {
  EmptyState,
  ErrorState,
  FirstRunGuide,
  LoadingState,
  PermissionDeniedState,
} from "@/components/app/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import i18n from "@/lib/i18n";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";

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
  vi.restoreAllMocks();
});

describe("PermissionDeniedState (compliance surface)", () => {
  it("defaults to the Arabic denied copy and reveals no data", () => {
    render(<PermissionDeniedState />);
    expect(screen.getByRole("heading", { name: ar.states.deniedTitle })).toBeInTheDocument();
    expect(screen.getByText(ar.states.deniedHint)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders caller copy with a safe way out, in English too", async () => {
    await setLanguage("en");
    render(
      <PermissionDeniedState
        title={en.platform.noAccess}
        hint={en.platform.noAccessHint}
        action={<button>Dashboard</button>}
      />,
    );
    expect(screen.getByRole("heading", { name: en.platform.noAccess })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dashboard" })).toBeInTheDocument();
  });

  it("wears the notebook stamp, not a bubble chip, and never prints", () => {
    const { container } = render(<PermissionDeniedState />);
    const frame = container.firstElementChild;
    expect(frame).toHaveClass("notebook-surface");
    expect(frame).toHaveClass("ledger-margin");
    expect(frame).toHaveClass("print:hidden");
    expect(container.innerHTML).not.toContain("rounded-3xl");
    expect(container.innerHTML).not.toContain("bg-accent");
  });
});

describe("guided EmptyState / ErrorState", () => {
  it("search-empty and plain-empty both guide to the next action", () => {
    const { rerender } = render(
      <EmptyState
        kind="search"
        title="لا نتائج"
        hint="جرّب كلمة أخرى"
        action={<button>مسح</button>}
      />,
    );
    expect(screen.getByText("لا نتائج")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "مسح" })).toBeInTheDocument();
    rerender(<EmptyState title="فارغ" secondaryAction={<button>لاحقاً</button>} />);
    expect(screen.getByRole("button", { name: "لاحقاً" })).toBeInTheDocument();
  });

  it("error shows the reassuring hint and a retry that can be in flight", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ErrorState title="تعذّر الجلب" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent(ar.states.errorHint);
    fireEvent.click(screen.getByRole("button", { name: ar.common.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<ErrorState title="تعذّر الجلب" kind="network" onRetry={onRetry} retrying />);
    const retry = screen.getByRole("button", { name: ar.states.retrying });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute("aria-busy", "true");
  });
});

describe("layout-shaped LoadingState", () => {
  it.each(["cards", "table", "list", "form", "page"] as const)(
    "%s variant announces once, is busy, and hides skeletons from AT",
    (variant) => {
      const { container } = render(<LoadingState variant={variant} rows={3} />);
      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-busy", "true");
      expect(status).toHaveClass("print:hidden");
      const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
      expect(skeletons.length).toBeGreaterThan(0);
      skeletons.forEach((node) => expect(node).toHaveAttribute("aria-hidden", "true"));
    },
  );

  it("Skeleton itself is decorative and motion-safe", () => {
    const { container } = render(<Skeleton className="h-4 w-24" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.firstElementChild).toHaveClass("motion-reduce:animate-none");
  });
});

describe("FirstRunGuide", () => {
  const steps = [
    { title: "راجع ملف المؤسسة", done: true },
    { title: "أنشئ أول فرع", hint: "الفروع تنظّم الطلاب", action: <button>فرع جديد</button> },
    { title: "أضف أول قسم", action: <button>قسم جديد</button> },
  ];

  it("marks done/next, reports progress, and only offers pending actions", () => {
    render(<FirstRunGuide steps={steps} />);
    expect(screen.getByRole("heading", { name: ar.states.firstRunTitle })).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "1");
    expect(bar).toHaveAttribute("aria-valuemax", "3");
    expect(screen.getByText(ar.states.firstRunDone)).toBeInTheDocument();
    expect(screen.getByText(ar.states.firstRunNext)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "فرع جديد" })).toBeInTheDocument();
    expect(screen.getByText("أنشئ أول فرع").closest("li")).toHaveAttribute("aria-current", "step");
  });

  it("celebrates completion and can be dismissed", () => {
    const onDismiss = vi.fn();
    render(<FirstRunGuide steps={[{ title: "أ", done: true }]} onDismiss={onDismiss} />);
    expect(screen.getByText(ar.states.firstRunAllDone)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ar.states.dismiss }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("paper print components (no PrintStyles)", () => {
  it("exports no competing print stylesheet component", () => {
    expect(printModule).not.toHaveProperty("PrintStyles");
  });

  it("letterhead and footer exist only on paper", () => {
    const { container } = render(
      <>
        <PrintHeader title="تقرير الحضور" subtitle="التقارير المتقدمة" />
        <PrintFooter />
      </>,
    );
    expect(screen.getByText("تقرير الحضور")).toBeInTheDocument();
    expect(screen.getByText(ar.common.appName)).toBeInTheDocument();
    expect(screen.getByText(ar.common.tagline)).toHaveClass("print:block");
    expect(container.firstElementChild).toHaveClass("double-rule");
    expect(container.firstElementChild).toHaveClass("hidden");
    expect(container.firstElementChild).toHaveClass("print:flex");
  });

  it("print button prints and hides itself on paper", () => {
    const print = vi.fn();
    Object.defineProperty(window, "print", { writable: true, value: print });
    render(<PrintButton />);
    const button = screen.getByRole("button", { name: ar.states.print });
    expect(button).toHaveClass("print:hidden");
    fireEvent.click(button);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("NoPrint / PrintOnly split screen and paper", () => {
    render(
      <>
        <NoPrint>أدوات</NoPrint>
        <PrintOnly>توقيع</PrintOnly>
      </>,
    );
    expect(screen.getByText("أدوات")).toHaveClass("print:hidden");
    expect(screen.getByText("توقيع")).toHaveClass("hidden");
    expect(screen.getByText("توقيع")).toHaveClass("print:block");
  });
});

describe("alert tones and locale parity", () => {
  it("warning and success alerts carry identity tones", () => {
    const { rerender } = render(
      <Alert variant="warning">
        <AlertTitle>تنبيه</AlertTitle>
        <AlertDescription>راجع الرسوم</AlertDescription>
      </Alert>,
    );
    expect(screen.getByRole("alert")).toHaveAttribute("data-slot", "alert");
    expect(screen.getByRole("alert").className).toContain("bg-chip-amber");
    rerender(
      <Alert variant="success">
        <AlertDescription>تم الحفظ</AlertDescription>
      </Alert>,
    );
    expect(screen.getByRole("alert").className).toContain("bg-chip-green");
  });

  it("states keys match exactly between Arabic and English", () => {
    expect(Object.keys(ar.states).sort()).toEqual(Object.keys(en.states).sort());
  });
});
