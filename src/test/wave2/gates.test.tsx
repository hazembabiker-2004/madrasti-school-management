// Wave-2 gate component tests: RequireOrg / RequirePlatform / OrgSwitcher
// state machines (loading, error, no membership, inactive tenant, missing
// permission, allowed). Auth, shell and data hooks are mocked; the gate
// components themselves are the real product code. No network.
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OrgSwitcher } from "@/components/org/OrgSwitcher";
import { RequireOrg } from "@/components/org/RequireOrg";
import { RequirePlatform } from "@/components/app/RequirePlatform";
import i18n from "@/lib/i18n";
import { ar } from "@/locales/ar";
import type { Membership } from "@/lib/session";

const mocks = vi.hoisted(() => ({
  currentOrg: {
    loading: false,
    error: false,
    membership: null as Membership | null,
    memberships: [] as Membership[],
    refetch: vi.fn(),
    setOrg: vi.fn(),
  },
  perms: {
    loading: false,
    error: false,
    rows: [] as { permission_key: string; org_wide: boolean; branch_ids: string[] }[],
  },
  ctx: {
    isLoading: false,
    isError: false,
    data: null as { platform_permissions: string[] } | null,
    refetch: vi.fn(async () => undefined),
  },
}));

vi.mock("@/components/app/RequireAuth", () => ({
  RequireAuth: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/app/AppShell", () => ({
  AppShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
vi.mock("@/lib/current-org", () => ({ useCurrentOrg: () => mocks.currentOrg }));
vi.mock("@/lib/session", () => ({
  useOrgPerms: () => ({
    ...mocks.perms,
    can: (key: string) => mocks.perms.rows.some((r) => r.permission_key === key),
    canAll: (key: string) => mocks.perms.rows.some((r) => r.permission_key === key && r.org_wide),
    canIn: (key: string, branchId: string) =>
      mocks.perms.rows.some(
        (r) => r.permission_key === key && (r.org_wide || r.branch_ids.includes(branchId)),
      ),
  }),
  useCtx: () => mocks.ctx,
}));

function membership(overrides: Partial<Membership> = {}): Membership {
  return {
    membership_id: "m-1",
    organization_id: "org-1",
    name: "مدرسة النور",
    name_en: "Al-Noor School",
    slug: "al-noor",
    status: "active",
    locale: "ar",
    ...overrides,
  };
}

// Wrap language switches in act(...): i18next emits `languageChanged` even
// when unchanged, and still-mounted subscribers re-render on it outside
// act(...) otherwise (React warning). Same pattern as components.test.tsx.
const setLanguage = async (lng: "ar" | "en") => {
  await act(async () => {
    await i18n.changeLanguage(lng);
  });
};

beforeEach(async () => {
  await setLanguage("ar");
  mocks.currentOrg.loading = false;
  mocks.currentOrg.error = false;
  mocks.currentOrg.membership = membership();
  mocks.currentOrg.memberships = [membership()];
  mocks.currentOrg.refetch = vi.fn();
  mocks.currentOrg.setOrg = vi.fn();
  mocks.perms.loading = false;
  mocks.perms.error = false;
  mocks.perms.rows = [];
  mocks.ctx.isLoading = false;
  mocks.ctx.isError = false;
  mocks.ctx.data = { platform_permissions: [] };
  mocks.ctx.refetch = vi.fn(async () => undefined);
});

describe("RequireOrg", () => {
  it("shows the loading state while the current organization resolves", () => {
    mocks.currentOrg.loading = true;
    render(<RequireOrg title="الطلاب">{() => <p>قائمة الطلاب</p>}</RequireOrg>);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("قائمة الطلاب")).not.toBeInTheDocument();
  });

  it("shows a retryable error and calls refetch, never the children", () => {
    mocks.currentOrg.error = true;
    render(<RequireOrg title="الطلاب">{() => <p>قائمة الطلاب</p>}</RequireOrg>);
    expect(screen.getByRole("alert")).toHaveTextContent(ar.dashboard.contextError);
    fireEvent.click(screen.getByRole("button", { name: ar.common.retry }));
    expect(mocks.currentOrg.refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("قائمة الطلاب")).not.toBeInTheDocument();
  });

  it("shows the empty state with a dashboard link when the user has no organization", () => {
    mocks.currentOrg.membership = null;
    render(<RequireOrg title="الطلاب">{() => <p>قائمة الطلاب</p>}</RequireOrg>);
    expect(screen.getByText(ar.org.noOrganization)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ar.nav.dashboard })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  it("denies a suspended organization even though a membership exists", () => {
    mocks.currentOrg.membership = membership({ status: "suspended" });
    render(<RequireOrg title="الطلاب">{() => <p>قائمة الطلاب</p>}</RequireOrg>);
    expect(screen.getByText(ar.org.organizationNotActive)).toBeInTheDocument();
    expect(screen.queryByText("قائمة الطلاب")).not.toBeInTheDocument();
  });

  it("renders children with the organization id when no permission is required", () => {
    render(
      <RequireOrg title="الطلاب">
        {(orgId, m) => (
          <p>
            {orgId}:{m.slug}
          </p>
        )}
      </RequireOrg>,
    );
    expect(screen.getByText("org-1:al-noor")).toBeInTheDocument();
  });

  it("denies when the required permission is missing, allows when held", () => {
    const { rerender } = render(
      <RequireOrg title="الطلاب" perm="students.view">
        {() => <p>قائمة الطلاب</p>}
      </RequireOrg>,
    );
    expect(screen.getByText(ar.org.noAccess)).toBeInTheDocument();
    expect(screen.queryByText("قائمة الطلاب")).not.toBeInTheDocument();

    mocks.perms.rows = [{ permission_key: "students.view", org_wide: true, branch_ids: [] }];
    rerender(
      <RequireOrg title="الطلاب" perm="students.view">
        {() => <p>قائمة الطلاب</p>}
      </RequireOrg>,
    );
    expect(screen.getByText("قائمة الطلاب")).toBeInTheDocument();
  });

  it("accepts any one of a permission list and waits while permissions load", () => {
    mocks.perms.loading = true;
    const { rerender } = render(
      <RequireOrg title="الطلاب" perm={["students.manage", "students.view"]}>
        {() => <p>قائمة الطلاب</p>}
      </RequireOrg>,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    mocks.perms.loading = false;
    mocks.perms.rows = [{ permission_key: "students.manage", org_wide: false, branch_ids: ["b1"] }];
    rerender(
      <RequireOrg title="الطلاب" perm={["students.manage", "students.view"]}>
        {() => <p>قائمة الطلاب</p>}
      </RequireOrg>,
    );
    expect(screen.getByText("قائمة الطلاب")).toBeInTheDocument();
  });

  it("shows the permissions error state instead of denying silently", () => {
    mocks.perms.error = true;
    render(
      <RequireOrg title="الطلاب" perm="students.view">
        {() => <p>قائمة الطلاب</p>}
      </RequireOrg>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(ar.org.permissionsError);
  });
});

describe("RequirePlatform", () => {
  it("waits, then denies a user without the platform permission", () => {
    mocks.ctx.isLoading = true;
    const { rerender } = render(
      <RequirePlatform title="المنصة">
        <p>إدارة المنصة</p>
      </RequirePlatform>,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    mocks.ctx.isLoading = false;
    rerender(
      <RequirePlatform title="المنصة">
        <p>إدارة المنصة</p>
      </RequirePlatform>,
    );
    expect(screen.getByText(ar.platform.noAccess)).toBeInTheDocument();
    expect(screen.queryByText("إدارة المنصة")).not.toBeInTheDocument();
  });

  it("renders children for a platform viewer and retries on context error", () => {
    mocks.ctx.data = { platform_permissions: ["platform.organizations.view"] };
    const { rerender } = render(
      <RequirePlatform title="المنصة">
        <p>إدارة المنصة</p>
      </RequirePlatform>,
    );
    expect(screen.getByText("إدارة المنصة")).toBeInTheDocument();

    mocks.ctx.isError = true;
    mocks.ctx.data = null;
    rerender(
      <RequirePlatform title="المنصة">
        <p>إدارة المنصة</p>
      </RequirePlatform>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(ar.dashboard.contextError);
    fireEvent.click(screen.getByRole("button", { name: ar.common.retry }));
    expect(mocks.ctx.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("OrgSwitcher", () => {
  it("renders nothing without a membership", () => {
    mocks.currentOrg.membership = null;
    mocks.currentOrg.memberships = [];
    const { container } = render(<OrgSwitcher />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a static identity (name + slug) for a single organization", () => {
    render(<OrgSwitcher />);
    expect(screen.getByText("مدرسة النور")).toBeInTheDocument();
    expect(screen.getByText("al-noor")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("offers a labelled switcher when the user belongs to several organizations", () => {
    mocks.currentOrg.memberships = [
      membership(),
      membership({
        membership_id: "m-2",
        organization_id: "org-2",
        name: "مدرسة السلام",
        slug: "as-salam",
      }),
    ];
    render(<OrgSwitcher />);
    expect(screen.getByRole("combobox", { name: ar.org.switchOrganization })).toBeInTheDocument();
    expect(screen.getByText("مدرسة النور")).toBeInTheDocument();
  });
});
