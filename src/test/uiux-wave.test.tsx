// UI/UX wave 2026-12-27 (Nabil's six points): full دفتر connection
// page with sign-in disabled, welcome pages visible above the error
// state and replayable, first-entry-only splash with instant skip,
// public pages in distinct register layouts, one-question download
// with folded fingerprints, one-row desktop header, 44px targets.
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({ options, path }),
  Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "#"} {...rest}>
      {children}
    </a>
  ),
}));

import { ConnectionErrorPage } from "@/components/app/ConnectionState";
import { ConnectionContext, type ConnectionState } from "@/lib/connection-context";
import { OpeningSplash } from "@/components/app/MosaicWelcome";
import { FirstRunWelcome } from "@/components/app/WelcomeFlow";
import i18n from "@/lib/i18n";
import {
  hasSeenSplashThisSession,
  isSplashEntryPath,
  isWelcomeForced,
  markSplashSeenThisSession,
  markWelcomeSeen,
} from "@/lib/mosaic";
import { connectionGate } from "@/lib/public-config";
import { ar } from "@/locales/ar";
import { en } from "@/locales/en";
import { Route as AboutRoute } from "@/routes/about";
import { Route as DeveloperRoute } from "@/routes/developer";
import { Route as DownloadRoute } from "@/routes/download";
import { Route as PrivacyRoute } from "@/routes/privacy";

function pageComponent(route: { options: unknown }): ComponentType {
  const options = route.options as { component?: unknown };
  if (typeof options.component !== "function") throw new Error("route has no component");
  return options.component as ComponentType;
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

describe("connection gate decisions", () => {
  it("public pages render in every connection state — no loading gate", () => {
    for (const path of ["/download", "/about", "/privacy", "/developer"]) {
      expect(connectionGate(path, "checking")).toBe("render");
      expect(connectionGate(path, "unavailable")).toBe("render");
      expect(connectionGate(path, "ready")).toBe("render");
    }
  });

  it("gated pages wait briefly, then meet the connection page", () => {
    expect(connectionGate("/login", "checking")).toBe("checking");
    expect(connectionGate("/login", "unavailable")).toBe("connection-error");
    expect(connectionGate("/", "unavailable")).toBe("connection-error");
    expect(connectionGate("/login", "ready")).toBe("render");
  });
});

describe("full دفتر connection-error page", () => {
  it("tripped دفتر, human reason, retry, public pages, sign-in disabled", () => {
    const onRetry = vi.fn();
    const { container } = render(
      <ConnectionErrorPage reason="offline" retrying={false} onRetry={onRetry} />,
    );
    expect(container.querySelector('[data-pose="trip"]')).not.toBeNull();
    expect(screen.getByRole("heading", { name: "تعثّر دفتر في الطريق إليك" })).toBeInTheDocument();
    expect(screen.getByText(/الإنترنت مقطوع عن جهازك/)).toBeInTheDocument();
    expect(screen.getByText(/لم يضع منها شيء/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "تسجيل الدخول" })).toBeDisabled();
    expect(screen.getByText("تسجيل الدخول متوقف حتى يعود الاتصال")).toBeInTheDocument();
    for (const name of ["عن مدرستي", "تنزيل التطبيق", "الخصوصية والحماية", "عن المطوّر"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("server reason and retrying progress inside the button", () => {
    const { container } = render(
      <ConnectionErrorPage reason="server" retrying onRetry={() => undefined} />,
    );
    // Honest neutral reason: the known cause may be configuration, so
    // never claim a weak connection or a busy server (ar + en).
    expect(screen.getByText(/تعذّر تجهيز الاتصال بخادم مدرستي الآن/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/الاتصال ضعيف|الخادم مشغول/);
    expect(ar.connection.serverReason).toContain("تعذّر تجهيز الاتصال بخادم مدرستي الآن");
    expect(ar.connection.serverReason).not.toMatch(/ضعيف|مشغول/);
    expect(en.connection.serverReason).toContain(
      "could not get the connection to the Madrasti server ready",
    );
    expect(en.connection.serverReason).not.toMatch(/weak|busy/i);
    const retry = screen.getByRole("button", { name: "جارٍ المحاولة…" });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute("aria-busy", "true");
  });

  it("welcome pages stay visible and walkable above the error state", () => {
    markWelcomeSeen();
    render(
      <>
        <ConnectionErrorPage reason="server" retrying={false} onRetry={() => undefined} />
        <FirstRunWelcome enabled force />
      </>,
    );
    expect(screen.getByTestId("welcome-flow")).toHaveAttribute("data-page", "1");
    fireEvent.click(screen.getByRole("button", { name: "التالي" }));
    fireEvent.click(screen.getByRole("button", { name: "التالي" }));
    fireEvent.click(screen.getByRole("button", { name: "التالي" }));
    expect(screen.getByTestId("welcome-flow")).toHaveAttribute("data-page", "4");
    expect(screen.getByRole("heading", { name: "دفترك جاهز، لنبدأ" })).toBeInTheDocument();
  });
});

describe("first-entry splash", () => {
  it("only entry routes greet; public pages open directly", () => {
    expect(isSplashEntryPath("/")).toBe(true);
    expect(isSplashEntryPath("/login")).toBe(true);
    for (const path of ["/download", "/about", "/privacy", "/developer", "/dashboard"]) {
      expect(isSplashEntryPath(path)).toBe(false);
    }
  });

  it("once per session, and ?welcome=1 replays the welcome pages", () => {
    expect(hasSeenSplashThisSession()).toBe(false);
    markSplashSeenThisSession();
    expect(hasSeenSplashThisSession()).toBe(true);
    expect(isWelcomeForced("?welcome=1")).toBe(true);
    expect(isWelcomeForced("?welcome=0")).toBe(false);
    expect(isWelcomeForced("")).toBe(false);
  });

  it("instant skip dismisses the splash immediately", () => {
    const onDone = vi.fn();
    render(<OpeningSplash ready onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "تخطَّ الانتظار" }));
    expect(screen.queryByTestId("opening-splash")).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("public pages: register identity, distinct layouts", () => {
  const unavailable: ConnectionState = {
    status: "unavailable",
    reason: "server",
    retrying: false,
    retry: vi.fn(),
  };

  it("one-row desktop header, index tabs, sign-in disabled while down", () => {
    const Page = pageComponent(AboutRoute);
    const { container } = render(
      <ConnectionContext.Provider value={unavailable}>
        <Page />
      </ConnectionContext.Provider>,
    );
    expect(screen.getByTestId("public-header").className).toContain("lg:flex-nowrap");
    expect(screen.getByRole("button", { name: "تسجيل الدخول" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "تسجيل الدخول" })).toBeNull();
    expect(screen.getByTestId("connection-banner")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "حاول مجدداً" })).toBeInTheDocument();
    // Ruled paper, red margin, index tabs, دفتر poses, 44px nav.
    expect(container.querySelectorAll(".ruled-paper").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".ledger-margin").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".index-tab").length).toBeGreaterThan(2);
    expect(container.querySelectorAll("[data-pose]").length).toBeGreaterThan(2);
    for (const link of screen.getAllByRole("link", { name: "تنزيل التطبيق" })) {
      expect(link.className).toContain("min-h-11");
    }
  });

  it("about is a contents index, privacy a ledger, developer a cover", () => {
    const About = pageComponent(AboutRoute);
    const { container: about } = render(<About />);
    expect(about.querySelectorAll("ol li")).toHaveLength(6);
    expect(about.querySelector('[data-variant="margin-note"]')).not.toBeNull();
    expect(about.querySelector('[data-variant="ticket"]')).not.toBeNull();

    const Privacy = pageComponent(PrivacyRoute);
    const { container: privacy } = render(<Privacy />);
    expect(privacy.querySelectorAll("ol li")).toHaveLength(9);
    expect(privacy.querySelector('[data-pose="stamp"]')).not.toBeNull();
    // Human words before the abbreviation.
    expect(screen.getByText(/كل مدرسة ترى بياناتها هي فقط/)).toBeInTheDocument();
    expect(screen.getByText(/أثبت أنك إنسان/)).toBeInTheDocument();

    const Developer = pageComponent(DeveloperRoute);
    const { container: developer } = render(<Developer />);
    // Image 1 / SPEC §8.1: دفتر with the code laptop, identity card
    // («ح ب» disc + «مطور مدرستي» chip), Sudan/version cards, filled
    // contact button and the round Sudan stamp — not the old carry pose.
    expect(developer.querySelectorAll('[data-pose="code"]').length).toBeGreaterThanOrEqual(2);
    expect(developer.querySelectorAll(".sticker").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("ح ب")).toBeInTheDocument();
    expect(screen.getByText("مطور مدرستي")).toBeInTheDocument();
    expect(screen.getAllByText("صُنع في السودان").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("الإصدار").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("link", { name: /تواصل معنا/ })).toBeInTheDocument();
    expect(screen.getAllByText("مدرستي — السودان").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("توقيع المطوّر")).toBeInTheDocument();
  });

  it("download asks one question with two named answers and folded proof", () => {
    const Page = pageComponent(DownloadRoute);
    const { container } = render(<Page />);
    expect(screen.getByRole("heading", { name: "هاتفك قديم أم حديث؟" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "نزّل نسخة الهاتف القديم" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "نزّل نسخة الهاتف الحديث" })).toBeInTheDocument();
    expect(container.querySelector("table")).toBeNull();
    const details = container.querySelectorAll("details");
    expect(details).toHaveLength(2);
    for (const slip of details) {
      expect(slip.textContent).toMatch(/[0-9a-f]{64}/);
      expect(slip.hasAttribute("open")).toBe(false);
    }
    expect(screen.getAllByText(/التحقق من أن الملف أصلي/)).toHaveLength(2);
    expect(screen.getAllByText(/بصمة رقمية فريدة/)).toHaveLength(2);
  });
});
