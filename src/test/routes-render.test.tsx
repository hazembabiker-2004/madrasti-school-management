// Route render smoke for every page route (unit gap G1: previously only
// /login was rendered by a test; the other 27 pages were matched or
// source-checked but never mounted). Each real route component is mounted
// with an authenticated platform+org session, full permissions and an
// empty database (every list empty, every summary zero), then allowed to
// settle: a page must reach a real state (content, empty or error state)
// without crashing and without console.error/warn (setup.ts guard).
// This does not replace interaction tests per page; it proves no page
// white-screens on the empty-organization first-run path.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/lib/i18n";
import { ORG_PERMS } from "@/lib/org";
import { PLATFORM_PERMS } from "@/lib/platform";

const fake = vi.hoisted(() => {
  const ORG_ID = "org-1";
  const ctx = {
    user_id: "user-1",
    account: {
      email: "head@school.edu",
      display_name: "مديرة المدرسة",
      preferred_locale: "ar",
      status: "active",
    },
    platform_permissions: [
      "platform.organizations.view",
      "platform.organizations.manage",
      "platform.subscriptions.manage",
    ],
    needs_setup: false,
    memberships: [
      {
        membership_id: "mem-1",
        organization_id: ORG_ID,
        name: "مدرسة النور",
        name_en: "Al-Noor School",
        slug: "al-noor",
        status: "active",
        locale: "ar",
      },
    ],
  };

  type RpcResult = { data: unknown; error: null };
  // Set-returning RPCs chain .order().range() (SUPA-G4-06 paging).
  function rpc(name: string) {
    const pending = rpcResult(name);
    const builder: Record<string, unknown> = {};
    builder["order"] = () => builder;
    builder["range"] = () => builder;
    builder["then"] = (
      onFulfilled: (value: RpcResult) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => pending.then(onFulfilled, onRejected);
    return builder;
  }
  function rpcResult(name: string): Promise<RpcResult> {
    const ok = (data: unknown): Promise<RpcResult> => Promise.resolve({ data, error: null });
    switch (name) {
      case "my_context":
        return ok(ctx);
      case "my_permissions":
        // Filled by the test body via fake.state.permKeys (ORG_PERMS values).
        return ok(
          fake.state.permKeys.map((key) => ({
            permission_key: key,
            org_wide: true,
            branch_ids: [],
          })),
        );
      case "finance_summary":
        // Real FinanceSummary shape for an empty organization.
        return ok({
          currency_code: "SDG",
          invoiced_total: 0,
          collected_total: 0,
          outstanding_total: 0,
          discount_total: 0,
          invoice_count: 0,
          paid_count: 0,
          overdue_total: 0,
          overdue_students: 0,
        });
      case "platform_dashboard_stats":
      case "platform_organization_summary":
      case "advanced_report":
        return ok({});
      case "my_unread_notifications":
        return ok(0);
      default:
        return ok([]);
    }
  }

  // Chainable PostgREST stand-in: every filter/order/range returns the
  // builder; awaiting it yields an empty list; single-row reads yield null.
  function builder(): unknown {
    const target: Record<string, unknown> = {};
    const proxy: unknown = new Proxy(target, {
      get(_t, prop) {
        if (prop === "then")
          return (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 });
        if (prop === "maybeSingle" || prop === "single")
          return () => Promise.resolve({ data: null, error: null });
        return () => proxy;
      },
    });
    return proxy;
  }
  const from = () => builder();

  const state = { permKeys: [] as string[], navigate: vi.fn(async () => undefined) };
  return { ORG_ID, ctx, rpc, from, state };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "user-1" } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: null }, error: null }),
    },
    rpc: fake.rpc,
    from: fake.from,
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      }),
    },
  },
}));
vi.mock("@/lib/phase-db", () => ({ db: { rpc: fake.rpc, from: fake.from } }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({
    options,
    path,
    useParams: () => ({ orgId: fake.ORG_ID }),
    useSearch: () => ({}),
    useRouteContext: () => ({}),
  }),
  Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
    <a href={typeof to === "string" ? to : "#"} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => fake.state.navigate,
  useRouterState: () => ({ location: { pathname: "/org" } }),
}));

// Imported after the mocks above (vitest hoists vi.mock).
import { Route as ApiVersionRoute } from "@/routes/api/public/version";
import { Route as DashboardRoute } from "@/routes/dashboard";
import { Route as IndexRoute } from "@/routes/index";
import { Route as LoginRoute } from "@/routes/login";
import { Route as OrgAcademicsRoute } from "@/routes/org/academics";
import { Route as OrgAttendanceRoute } from "@/routes/org/attendance";
import { Route as OrgAuditRoute } from "@/routes/org/audit";
import { Route as OrgBranchesRoute } from "@/routes/org/branches";
import { Route as OrgBrandingRoute } from "@/routes/org/branding";
import { Route as OrgDepartmentsRoute } from "@/routes/org/departments";
import { Route as OrgEnrollmentsRoute } from "@/routes/org/enrollments";
import { Route as OrgFeesRoute } from "@/routes/org/fees";
import { Route as OrgGradesRoute } from "@/routes/org/grades";
import { Route as OrgIndexRoute } from "@/routes/org/index";
import { Route as OrgNotificationsRoute } from "@/routes/org/notifications";
import { Route as OrgProfileRoute } from "@/routes/org/profile";
import { Route as OrgRegistrationRoute } from "@/routes/org/registration";
import { Route as OrgReportsRoute } from "@/routes/org/reports";
import { Route as OrgRolesRoute } from "@/routes/org/roles";
import { Route as OrgStaffRoute } from "@/routes/org/staff";
import { Route as OrgStudentsRoute } from "@/routes/org/students";
import { Route as OrgSubscriptionRoute } from "@/routes/org/subscription";
import { Route as OrgTimetableRoute } from "@/routes/org/timetable";
import { Route as OrgUsersRoute } from "@/routes/org/users";
import { Route as PlatformRoute } from "@/routes/platform/index";
import { Route as PlatformOrgDetailRoute } from "@/routes/platform/organizations/$orgId";
import { Route as PlatformOrgsRoute } from "@/routes/platform/organizations/index";
import { Route as PlatformNewOrgRoute } from "@/routes/platform/organizations/new";
import { Route as SetupRoute } from "@/routes/setup";

type RouteLike = {
  path: string;
  options: {
    component?: ComponentType;
    head?: () => { meta?: { title?: string }[] };
    server?: {
      handlers: Record<string, (ctx: { request: Request }) => Promise<Response>>;
    };
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The real TanStack route type is far wider than this test reads (head
 * takes a context and may return a promise). Extract exactly the fields
 * under test with runtime checks instead of casting the whole route.
 */
function toRouteLike(route: { path: string; options: unknown }): RouteLike {
  const options = isRecord(route.options) ? route.options : {};
  const component =
    typeof options["component"] === "function"
      ? (options["component"] as ComponentType)
      : undefined;
  const headFn = options["head"];
  const head =
    typeof headFn === "function"
      ? () => {
          const result: unknown = headFn();
          if (!isRecord(result) || !Array.isArray(result["meta"])) return {};
          return {
            meta: result["meta"].map((entry) =>
              isRecord(entry) && typeof entry["title"] === "string"
                ? { title: entry["title"] }
                : {},
            ),
          };
        }
      : undefined;
  const server = isRecord(options["server"]) ? options["server"] : undefined;
  const rawHandlers = server && isRecord(server["handlers"]) ? server["handlers"] : undefined;
  const handlers: Record<string, (ctx: { request: Request }) => Promise<Response>> = {};
  if (rawHandlers) {
    for (const [method, handler] of Object.entries(rawHandlers)) {
      if (typeof handler === "function")
        handlers[method] = handler as (ctx: { request: Request }) => Promise<Response>;
    }
  }
  return {
    path: route.path,
    options: {
      ...(component ? { component } : {}),
      ...(head ? { head } : {}),
      ...(rawHandlers ? { server: { handlers } } : {}),
    },
  };
}

const pageRoutes: RouteLike[] = [
  IndexRoute,
  LoginRoute,
  SetupRoute,
  DashboardRoute,
  PlatformRoute,
  PlatformOrgsRoute,
  PlatformNewOrgRoute,
  PlatformOrgDetailRoute,
  OrgIndexRoute,
  OrgProfileRoute,
  OrgBranchesRoute,
  OrgDepartmentsRoute,
  OrgUsersRoute,
  OrgRolesRoute,
  OrgRegistrationRoute,
  OrgAuditRoute,
  OrgSubscriptionRoute,
  OrgBrandingRoute,
  OrgAcademicsRoute,
  OrgStudentsRoute,
  OrgStaffRoute,
  OrgEnrollmentsRoute,
  OrgAttendanceRoute,
  OrgGradesRoute,
  OrgTimetableRoute,
  OrgFeesRoute,
  OrgNotificationsRoute,
  OrgReportsRoute,
].map(toRouteLike);

beforeEach(async () => {
  fake.state.permKeys = Object.values(ORG_PERMS);
  expect(Object.values(PLATFORM_PERMS)).toEqual(fake.ctx.platform_permissions);
  await act(async () => {
    await i18n.changeLanguage("ar");
  });
  localStorage.clear();
});

describe("every page route renders on an empty organization", () => {
  it("covers all 28 page routes (29 route files minus the API route)", () => {
    expect(pageRoutes).toHaveLength(28);
    expect(new Set(pageRoutes.map((r) => r.path)).size).toBe(28);
  });

  it.each(pageRoutes.map((r) => [r.path, r] as const))(
    "%s mounts, settles and shows real text",
    async (_path, route) => {
      const Page = route.options.component;
      expect(Page, `${route.path} has no component`).toBeTypeOf("function");
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      const { container, unmount } = render(
        <QueryClientProvider client={queryClient}>{Page ? <Page /> : null}</QueryClientProvider>,
      );
      // Let session gate + queries settle into content/empty/error state.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      const text = container.textContent?.trim() ?? "";
      expect(text.length, `${route.path} rendered blank`).toBeGreaterThan(0);
      expect(text).not.toMatch(/undefined|NaN|\[object Object\]/);
      unmount();
      queryClient.clear();
    },
  );

  it("every page route declares an Arabic document title", () => {
    for (const route of pageRoutes) {
      const title = route.options.head?.().meta?.[0]?.title ?? "";
      expect(title, `${route.path} title`).toMatch(/[؀-ۿ]/);
    }
  });
});

describe("api/public/version server route", () => {
  const versionRoute = toRouteLike(ApiVersionRoute);
  const handlers = versionRoute.options.server?.handlers;

  it("answers GET allowed and OPTIONS preflight", async () => {
    expect(handlers).toBeDefined();
    const get = await handlers?.["GET"]?.({
      request: new Request("http://localhost/api/public/version"),
    });
    expect(get?.status).toBe(200);
    await expect(get?.json()).resolves.toMatchObject({ allowed: true });
    const options = await handlers?.["OPTIONS"]?.({
      request: new Request("http://localhost/api/public/version", { method: "OPTIONS" }),
    });
    expect(options?.status).toBe(204);
  });
});
