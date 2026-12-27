// Login connection honesty (Tech Lead blockers, 2026-12-27): every
// Supabase configuration failure — not only "Missing environment" —
// pauses sign-in with the neutral reason, and "حاول مجدداً" re-checks
// through the root and re-enables the form instead of dead-ending.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  signInWithPassword: vi.fn(async (): Promise<never> => {
    throw new Error(
      "The Supabase key configured for a public client is not a publishable " +
        "(sb_publishable_…) or legacy anon key. Refusing to start; fix the " +
        "Supabase environment configuration.",
    );
  }),
  navigate: vi.fn(async () => undefined),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signInWithPassword: fake.signInWithPassword } },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({ options, path }),
  Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "#"} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => fake.navigate,
}));

import { ConnectionContext, type ConnectionState } from "@/lib/connection-context";
import i18n from "@/lib/i18n";
import { Route as LoginRoute } from "@/routes/login";

function pageComponent(route: { options: unknown }): ComponentType {
  const options = route.options as { component?: unknown };
  if (typeof options.component !== "function") throw new Error("route has no component");
  return options.component as ComponentType;
}

beforeEach(async () => {
  localStorage.clear();
  fake.signInWithPassword.mockClear();
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

describe("login configuration failure", () => {
  it("non-missing guard error disables sign-in; retry re-checks and re-enables", async () => {
    const retry = vi.fn();
    const connection: ConnectionState = {
      status: "ready",
      reason: "server",
      retrying: false,
      retry,
    };
    const LoginPage = pageComponent(LoginRoute);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectionContext.Provider value={connection}>
          <LoginPage />
        </ConnectionContext.Provider>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), {
      target: { value: "head@school.edu" },
    });
    fireEvent.change(screen.getByLabelText("كلمة المرور"), {
      target: { value: "password123" },
    });
    const signIn = screen.getByRole("button", { name: "تسجيل الدخول" });
    expect(signIn).toBeEnabled();

    await act(async () => {
      fireEvent.click(signIn);
    });

    expect(fake.signInWithPassword).toHaveBeenCalledTimes(1);
    // Honest neutral reason, sign-in paused — no weak/busy claim.
    expect(screen.getByText(/تعذّر تجهيز الاتصال بخادم مدرستي الآن/)).toBeInTheDocument();
    expect(screen.getByText("تسجيل الدخول متوقف حتى يعود الاتصال")).toBeInTheDocument();
    expect(signIn).toBeDisabled();

    // Retry re-checks through the root and re-enables sign-in at once.
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(signIn).toBeEnabled();
    expect(screen.queryByText("تسجيل الدخول متوقف حتى يعود الاتصال")).not.toBeInTheDocument();
  });
});
