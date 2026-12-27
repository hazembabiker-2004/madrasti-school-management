// Opening splash, first-run welcome pages, cache-first loading and
// duplicate-request guards (UI/UX wave 2026-12-27, web slice).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MosaicProgress, OpeningSplash } from "@/components/app/MosaicWelcome";
import { ErrorState, LoadingState } from "@/components/app/states";
import { FirstRunWelcome, WelcomeFlow } from "@/components/app/WelcomeFlow";
import i18n from "@/lib/i18n";
import {
  hasSeenWelcome,
  markWelcomeSeen,
  splashHoldMs,
  syncProgress,
  useGuardedAction,
  WELCOME_SEEN_KEY,
} from "@/lib/mosaic";

const setReducedMotion = (reduced: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: reduced && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
};

beforeEach(async () => {
  localStorage.clear();
  setReducedMotion(false);
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

afterEach(() => {
  vi.useRealTimers();
  setReducedMotion(false);
});

describe("mosaic helpers", () => {
  it("welcome seen flag round-trips through local storage", () => {
    expect(hasSeenWelcome()).toBe(false);
    markWelcomeSeen();
    expect(localStorage.getItem(WELCOME_SEEN_KEY)).not.toBeNull();
    expect(hasSeenWelcome()).toBe(true);
  });

  it("sync progress is honest: percent only against a real peak", () => {
    expect(syncProgress(0, 0)).toBeNull();
    expect(syncProgress(10, 10)).toEqual({ done: 0, total: 10, percent: 0 });
    expect(syncProgress(10, 3)).toEqual({ done: 7, total: 10, percent: 70 });
    expect(syncProgress(4, 0)).toEqual({ done: 4, total: 4, percent: 100 });
    // Remaining can never exceed the observed peak.
    expect(syncProgress(4, 9)?.percent).toBe(0);
  });

  it("reduced motion holds the splash for zero milliseconds", () => {
    expect(splashHoldMs(true)).toBe(0);
    expect(splashHoldMs(false)).toBeGreaterThan(0);
    expect(splashHoldMs(false)).toBeLessThanOrEqual(1000);
  });
});

describe("OpeningSplash", () => {
  it("greets with «مدرستي» before sign-in and leaves once ready", () => {
    vi.useFakeTimers();
    render(<OpeningSplash ready />);
    expect(screen.getByTestId("opening-splash")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "مدرستي" })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.queryByTestId("opening-splash")).not.toBeInTheDocument();
  });

  it("never traps the person: hard cap even if never ready", () => {
    vi.useFakeTimers();
    render(<OpeningSplash ready={false} />);
    act(() => {
      vi.advanceTimersByTime(2400);
    });
    expect(screen.queryByTestId("opening-splash")).not.toBeInTheDocument();
  });

  it("reduced motion: leaves immediately when ready", () => {
    setReducedMotion(true);
    vi.useFakeTimers();
    render(<OpeningSplash ready />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.queryByTestId("opening-splash")).not.toBeInTheDocument();
  });
});

describe("WelcomeFlow", () => {
  it("one idea per page, clear button, skip marks seen forever", () => {
    const onDone = vi.fn();
    render(<WelcomeFlow onDone={onDone} />);
    expect(screen.getByRole("heading", { name: "أهلاً بك، أنا دفتر" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    fireEvent.click(screen.getByRole("button", { name: "التالي" }));
    expect(screen.getByRole("heading", { name: "كشف الحضور يعمل بلا إنترنت" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تخطَّ الترحيب" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(hasSeenWelcome()).toBe(true);
  });

  it("finishing the last page marks seen; English mirrors Arabic", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    const onDone = vi.fn();
    render(<WelcomeFlow onDone={onDone} />);
    expect(screen.getByRole("heading", { name: "Hello, I am Daftar" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Your register is ready" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start now" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(hasSeenWelcome()).toBe(true);
  });

  it("gate shows once, then never returns; disabled routes stay clean", () => {
    const { rerender } = render(<FirstRunWelcome enabled={false} />);
    expect(screen.queryByTestId("welcome-flow")).not.toBeInTheDocument();
    expect(hasSeenWelcome()).toBe(false);
    rerender(<FirstRunWelcome enabled />);
    expect(screen.getByTestId("welcome-flow")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تخطَّ الترحيب" }));
    expect(screen.queryByTestId("welcome-flow")).not.toBeInTheDocument();
    rerender(<FirstRunWelcome enabled />);
    expect(screen.queryByTestId("welcome-flow")).not.toBeInTheDocument();
  });
});

describe("cache-first loading and honest progress", () => {
  it("shows saved content immediately instead of skeletons", () => {
    const { container } = render(
      <LoadingState cachedContent={<p>كشف محفوظ على الجهاز</p>} label="جارٍ التحديث…" />,
    );
    expect(screen.getByText("كشف محفوظ على الجهاز")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });

  it("progress with real counts is a true progressbar", () => {
    render(<LoadingState progress={{ label: "جارٍ المزامنة… 7/10", percent: 70 }} />);
    const bar = screen.getByRole("progressbar", { name: "جارٍ المزامنة… 7/10" });
    expect(bar).toHaveAttribute("aria-valuenow", "70");
  });

  it("indeterminate progress invents no percentage", () => {
    render(<MosaicProgress label="جارٍ المزامنة…" />);
    const bar = screen.getByRole("progressbar", { name: "جارٍ المزامنة…" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });
});

describe("duplicate-request guards", () => {
  it("useGuardedAction runs once while in flight", async () => {
    const action = vi.fn(() => new Promise<void>(() => {}));
    function Probe() {
      const { run, pending } = useGuardedAction(action);
      return (
        <button disabled={pending} onClick={() => run()}>
          {pending ? "جارٍ…" : "أرسل"}
        </button>
      );
    }
    render(<Probe />);
    const button = screen.getByRole("button", { name: "أرسل" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "جارٍ…" })).toBeDisabled();
  });

  it("error retry ignores a double tap, then re-arms", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<ErrorState title="تعذّر الجلب" onRetry={onRetry} />);
    const retry = screen.getByRole("button", { name: "حاول مرة أخرى" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(retry).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(900);
    });
    fireEvent.click(screen.getByRole("button", { name: "حاول مرة أخرى" }));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
