// Entry route (/) failure handling: the "connection settings are
// incomplete" alert is only for a genuine Supabase configuration
// failure (missing environment, non-publishable key, project guard).
// A transient network/session failure must not raise that false alert;
// the visitor is sent to /login, which handles the retry.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<unknown>>(),
  navigate: vi.fn(async () => undefined),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: fake.getSession },
    rpc: async () => ({ data: null, error: null }),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({ options, path }),
  useNavigate: () => fake.navigate,
}));

// Imported after the mocks above (vitest hoists vi.mock).
import i18n from "@/lib/i18n";
import { Route as IndexRoute } from "@/routes/index";

function pageComponent(route: { options: unknown }): ComponentType {
  const options =
    typeof route.options === "object" && route.options !== null
      ? (route.options as Record<string, unknown>)
      : {};
  const component = options["component"];
  if (typeof component !== "function") throw new Error("index route has no component");
  return component as ComponentType;
}

function renderIndex() {
  const Page = pageComponent(IndexRoute);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  fake.getSession.mockReset();
  fake.navigate.mockClear();
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
});

describe("entry route failure handling", () => {
  it("shows the configuration alert only for a genuine configuration error", async () => {
    fake.getSession.mockRejectedValue(
      new Error(
        "Missing Supabase environment variable(s): SUPABASE_URL. " +
          "Set them in the environment configuration.",
      ),
    );
    renderIndex();
    expect(
      await screen.findByText("إعدادات الاتصال غير مكتملة. تواصل مع مسؤول المنصة."),
    ).toBeInTheDocument();
    expect(fake.navigate).not.toHaveBeenCalled();
  });

  it("sends a transient network failure to /login with no configuration alert", async () => {
    fake.getSession.mockRejectedValue(new TypeError("Failed to fetch"));
    renderIndex();
    await waitFor(() =>
      expect(fake.navigate).toHaveBeenCalledWith({ to: "/login", replace: true }),
    );
    expect(screen.queryByText("إعدادات الاتصال غير مكتملة. تواصل مع مسؤول المنصة.")).toBeNull();
  });

  it("sends a transient session failure to /login with no configuration alert", async () => {
    fake.getSession.mockRejectedValue(new Error("Invalid Refresh Token: Refresh Token Not Found"));
    renderIndex();
    await waitFor(() =>
      expect(fake.navigate).toHaveBeenCalledWith({ to: "/login", replace: true }),
    );
    expect(screen.queryByText("إعدادات الاتصال غير مكتملة. تواصل مع مسؤول المنصة.")).toBeNull();
  });
});
