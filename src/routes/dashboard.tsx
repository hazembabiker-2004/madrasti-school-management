import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Building2,
  HeartHandshake,
  KeyRound,
  LayoutDashboard,
  Plus,
  Settings2,
  UserRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import {
  AttentionQueue,
  QuickActions,
  type AttentionItem,
  type QuickAction,
} from "@/components/app/dashboard-ui";
import { WelcomeMosaic } from "@/components/app/MosaicWelcome";
import { PendingInvitations } from "@/components/app/PendingInvitations";
import { RequireAuth } from "@/components/app/RequireAuth";
import { CacheFreshness, EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { Badge } from "@/components/ui/badge";
import { initials } from "@/lib/dashboard";
import { useCurrentOrgStore } from "@/lib/current-org";
import { orgName, usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, PLATFORM_PERMS } from "@/lib/platform";
import { dashboardBundleOptions } from "@/lib/home-bundle";
import { getOfflineUserId } from "@/lib/offline";
import { useCtx } from "@/lib/session";
import { useQuery } from "@tanstack/react-query";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ title: "لوحة البداية | مدرستي" }] }),
  component: () => (
    <RequireAuth>
      <DashboardPage />
    </RequireAuth>
  ),
});

function Card({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof UserRound;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="notebook-surface p-6">
      <h2 className="mb-4 flex items-center gap-2 font-bold">
        <span className="stamp-outline grid size-9 place-items-center bg-chip-green text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function DashboardPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
  // One bundled, scope-isolated query for the whole home: portal
  // schools (family accounts have no membership; fail-closed on
  // error) and pending invitations in parallel, seeded instantly
  // from the on-device copies and refreshed in the background.
  const bundle = useQuery({
    ...dashboardBundleOptions({
      userId: ctx.data?.user_id ?? getOfflineUserId() ?? "",
      orgId: "self",
      branchId: null,
      // Portal links and invitations are account-scoped: platform
      // permissions do not change them, so the role segment is
      // constant. A fingerprint of ctx would change the bundle key
      // when ctx lands and refetch both parts if they finished first.
      role: "account",
    }),
    // Starts in parallel with ctx: RequireAuth has already told
    // the offline layer who is signed in before children render.
    enabled: Boolean(ctx.data?.user_id ?? getOfflineUserId()),
  });
  const portalLinks = bundle.data?.portalLinks.ok ? bundle.data.portalLinks.data : [];
  const setOrg = useCurrentOrgStore((s) => s.setOrg);
  const data = ctx.data;
  const name = data?.account?.display_name || data?.account?.email || "";

  return (
    <AppShell
      title={name ? t("dashboard.welcome", { name }) : t("dashboard.title")}
      subtitle={t("dashboard.subtitle")}
    >
      {ctx.isLoading ? (
        <LoadingState />
      ) : ctx.isError || !data ? (
        <ErrorState title={t("dashboard.contextError")} onRetry={() => void ctx.refetch()} />
      ) : (
        <div className="space-y-6">
          {/* Welcome sheet: دفتر greets the person, the organization name
              assembles as mosaic, then their data follows below. */}
          <WelcomeMosaic
            greeting={name ? t("dashboard.welcome", { name }) : t("common.welcomeMosaic")}
            hint={t("dashboard.welcomeHint")}
          />
          <AttentionQueue
            title={t("dashboard.needsAttention")}
            items={
              data.needs_setup
                ? [
                    {
                      key: "setup",
                      text: t("dashboard.setupNeeded"),
                      to: "/setup",
                      action: t("dashboard.openSetup"),
                      tone: "warning",
                    } satisfies AttentionItem,
                  ]
                : []
            }
            allClearTitle={t("dashboard.allClearTitle")}
            allClearHint={t("dashboard.allClearHint")}
          />

          <CacheFreshness
            dataUpdatedAt={bundle.dataUpdatedAt}
            isFetching={bundle.isFetching}
            hasData={Boolean(bundle.data)}
          />

          <PendingInvitations
            {...(bundle.data
              ? {
                  bundled: bundle.data.invitations,
                  onRetryBundled: () => void bundle.refetch(),
                }
              : {})}
          />

          {portalLinks.length > 0 ? (
            <Card icon={HeartHandshake} title={t("family.navLabel")}>
              <ul className="grid gap-4 sm:grid-cols-2">
                {portalLinks
                  .filter(
                    (link, index, all) =>
                      all.findIndex((other) => other.organizationId === link.organizationId) ===
                      index,
                  )
                  .map((link) => (
                    <li key={link.linkId}>
                      <Link
                        to="/org/family"
                        className="block rounded-xl border bg-background p-5 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <p className="truncate font-bold">
                          {lang === "en" && link.organizationNameEn
                            ? link.organizationNameEn
                            : link.organizationName}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {link.kind === "guardian"
                            ? t("family.childrenTitle")
                            : t("family.myPageTitle")}
                          {link.status === "suspended"
                            ? ` · ${t("family.adminStateSuspended")}`
                            : ""}
                        </p>
                      </Link>
                    </li>
                  ))}
              </ul>
            </Card>
          ) : null}

          <div className="grid gap-6 xl:grid-cols-2">
            <Card icon={UserRound} title={t("dashboard.account")}>
              <dl className="space-y-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted-foreground">{t("dashboard.email")}</dt>
                  <dd dir="ltr" className="font-medium">
                    {data.account?.email ?? "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-muted-foreground">{t("dashboard.status")}</dt>
                  <dd>
                    <Badge variant={data.account?.status === "active" ? "default" : "secondary"}>
                      {data.account?.status === "active"
                        ? t("dashboard.active")
                        : (data.account?.status ?? "—")}
                    </Badge>
                  </dd>
                </div>
              </dl>
            </Card>

            <Card icon={KeyRound} title={t("dashboard.platformPermissions")}>
              {data.platform_permissions.length === 0 ? (
                <p className="text-sm leading-6 text-muted-foreground">
                  {t("dashboard.noPlatformPermissions")}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-2" dir="ltr">
                  {data.platform_permissions.map((p) => (
                    <li key={p}>
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {p}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card icon={Building2} title={t("dashboard.organizations")}>
            {data.memberships.length === 0 ? (
              <EmptyState
                title={t("dashboard.noOrganizations")}
                hint={t("dashboard.noOrganizationsHint")}
              />
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {data.memberships.map((m) => (
                  <li key={m.membership_id}>
                    <Link
                      to="/org"
                      onClick={() => setOrg(m.organization_id)}
                      className="block rounded-xl border bg-background p-5 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="grid size-11 shrink-0 place-items-center rounded-full bg-chip-green text-sm font-bold text-chip-green-foreground"
                          aria-hidden
                        >
                          {initials(orgName(m, lang))}
                        </span>
                        <p className="min-w-0 flex-1 truncate font-bold">{orgName(m, lang)}</p>
                        <Badge variant={m.status === "active" ? "default" : "secondary"}>
                          {m.status === "active"
                            ? t("platform.orgStatus.active")
                            : t(`platform.orgStatus.${m.status}`)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground" dir="ltr">
                        {m.slug}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <QuickActions
            title={t("dashboard.quickActions")}
            actions={[
              ...(data.needs_setup
                ? [
                    {
                      key: "setup",
                      icon: Settings2,
                      label: t("dashboard.openSetup"),
                      hint: t("dashboard.setupHint"),
                      to: "/setup",
                      primary: true,
                    } satisfies QuickAction,
                  ]
                : []),
              ...(hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.view)
                ? [
                    {
                      key: "platform",
                      icon: LayoutDashboard,
                      label: t("nav.platformHome"),
                      hint: t("dashboard.platformHint"),
                      to: "/platform",
                    } satisfies QuickAction,
                    {
                      key: "organizations",
                      icon: Building2,
                      label: t("nav.organizations"),
                      hint: t("dashboard.organizationsHint"),
                      to: "/platform/organizations",
                    } satisfies QuickAction,
                  ]
                : []),
              ...(hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.manage)
                ? [
                    {
                      key: "new-organization",
                      icon: Plus,
                      label: t("nav.newOrganization"),
                      hint: t("dashboard.newOrganizationHint"),
                      to: "/platform/organizations/new",
                      primary: true,
                    } satisfies QuickAction,
                  ]
                : []),
              ...(data.memberships.length > 0
                ? [
                    {
                      key: "org-home",
                      icon: Building2,
                      label: t("nav.orgHome"),
                      hint: t("dashboard.orgHomeHint"),
                      to: "/org",
                    } satisfies QuickAction,
                  ]
                : []),
            ]}
          />
        </div>
      )}
    </AppShell>
  );
}
