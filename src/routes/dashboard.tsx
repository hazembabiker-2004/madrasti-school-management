import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Building2,
  KeyRound,
  Plus,
  Settings2,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import {
  AttentionQueue,
  Panel,
  PanelHeader,
  QuickActions,
  type QuickAction,
} from "@/components/app/dashboard-ui";
import { RequireAuth } from "@/components/app/RequireAuth";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { StatCard } from "@/components/platform/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCurrentOrgStore } from "@/lib/current-org";
import { initials, sharePercent } from "@/lib/dashboard";
import { orgName, usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, PLATFORM_PERMS } from "@/lib/platform";
import { useCtx } from "@/lib/session";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ title: "لوحة البداية | مدرستي" }] }),
  component: () => (
    <RequireAuth>
      <DashboardPage />
    </RequireAuth>
  ),
});

function DashboardPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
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
        <DashboardContent data={data} lang={lang} setOrg={setOrg} />
      )}
    </AppShell>
  );
}

function DashboardContent({
  data,
  lang,
  setOrg,
}: {
  data: NonNullable<ReturnType<typeof useCtx>["data"]>;
  lang: "ar" | "en";
  setOrg: (orgId: string) => void;
}) {
  const { t } = useTranslation();
  const activeMemberships = data.memberships.filter((m) => m.status === "active").length;
  const canViewPlatform = hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.view);
  // create_organization requires manage AND view; gate the create entry on both.
  const canCreatePlatform =
    canViewPlatform && hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.manage);

  const actions: QuickAction[] = [
    ...(data.needs_setup
      ? [
          {
            key: "setup",
            icon: Settings2,
            label: t("dashboard.openSetup"),
            to: "/setup",
            primary: true,
          } satisfies QuickAction,
        ]
      : []),
    ...(canViewPlatform
      ? [
          {
            key: "platform",
            icon: Building2,
            label: t("nav.platformHome"),
            hint: t("dash.platformHomeHint"),
            to: "/platform",
          } satisfies QuickAction,
          {
            key: "organizations",
            icon: Building2,
            label: t("nav.organizations"),
            hint: t("dash.organizationsHint"),
            to: "/platform/organizations",
          } satisfies QuickAction,
        ]
      : []),
    ...(canCreatePlatform
      ? [
          {
            key: "new-organization",
            icon: Plus,
            label: t("nav.newOrganization"),
            hint: t("dash.newOrganizationHint"),
            to: "/platform/organizations/new",
            primary: true,
          } satisfies QuickAction,
        ]
      : []),
    ...(data.memberships.length > 0
      ? [
          {
            key: "org",
            icon: Building2,
            label: t("nav.orgHome"),
            hint: t("dash.orgHomeHint"),
            to: "/org",
          } satisfies QuickAction,
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={Building2}
          label={t("dash.myOrganizations")}
          value={data.memberships.length}
        />
        <StatCard
          icon={UserRound}
          label={t("dash.activeMemberships")}
          value={activeMemberships}
          share={sharePercent(activeMemberships, data.memberships.length)}
          shareLabel={t("dash.shareOfMemberships", {
            percent: new Intl.NumberFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
              maximumFractionDigits: 0,
            }).format(Math.round(sharePercent(activeMemberships, data.memberships.length))),
          })}
          hint={t("dash.shareOfMemberships", {
            percent: new Intl.NumberFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
              maximumFractionDigits: 0,
            }).format(Math.round(sharePercent(activeMemberships, data.memberships.length))),
          })}
        />
        <StatCard
          icon={KeyRound}
          label={t("dash.platformAccess")}
          value={data.platform_permissions.length}
        />
      </div>

      {data.needs_setup ? (
        <AttentionQueue
          title={t("dashboard.needsAttention")}
          items={[
            {
              key: "setup",
              text: t("dashboard.setupNeeded"),
              to: "/setup",
              action: t("dashboard.openSetup"),
              tone: "warning",
            },
          ]}
          allClearTitle={t("dash.allClear")}
          allClearHint={t("dash.allClearHint")}
        />
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <Panel className="xl:col-span-3">
          <PanelHeader icon={Building2} title={t("dashboard.organizations")} />
          {data.memberships.length === 0 ? (
            <EmptyState
              title={t("dashboard.noOrganizations")}
              hint={t("dashboard.noOrganizationsHint")}
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {data.memberships.map((m) => (
                <li key={m.membership_id}>
                  <Link
                    to="/org"
                    onClick={() => setOrg(m.organization_id)}
                    aria-label={`${t("dash.enterOrganization")}: ${orgName(m, lang)}`}
                    className="group flex h-full items-start gap-3 rounded-2xl border bg-background p-4 transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-sm font-bold text-accent-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      {initials(orgName(m, lang))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-bold leading-6">{orgName(m, lang)}</span>
                        <Badge variant={m.status === "active" ? "default" : "secondary"}>
                          {m.status === "active"
                            ? t("platform.orgStatus.active")
                            : t(`platform.orgStatus.${m.status}`)}
                        </Badge>
                      </span>
                      <span
                        className="mt-0.5 block truncate text-sm text-muted-foreground"
                        dir="ltr"
                      >
                        {m.slug}
                      </span>
                      <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary">
                        {t("dash.enterOrganization")}
                        <ArrowLeft className="size-4 ltr:rotate-180" aria-hidden />
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="space-y-6 xl:col-span-2">
          <QuickActions title={t("dashboard.quickActions")} actions={actions} />
          <Panel>
            <PanelHeader icon={UserRound} title={t("dashboard.account")} />
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">{t("dashboard.email")}</dt>
                <dd dir="ltr" className="min-w-0 truncate font-medium">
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
            <div className="mt-5 border-t pt-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
                <KeyRound className="size-4 text-muted-foreground" aria-hidden />
                {t("dashboard.platformPermissions")}
              </p>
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
            </div>
            {data.needs_setup ? (
              <p className="mt-4 flex items-start gap-2 text-sm leading-6 text-muted-foreground">
                <TriangleAlert className="mt-1 size-4 shrink-0 text-warning-text" aria-hidden />
                {t("dashboard.setupNeeded")}
              </p>
            ) : null}
            {canCreatePlatform ? (
              <Button asChild className="mt-4 min-h-11 w-full">
                <Link to="/platform/organizations/new">
                  <Plus className="size-4" aria-hidden />
                  {t("nav.newOrganization")}
                </Link>
              </Button>
            ) : null}
          </Panel>
        </div>
      </div>
    </div>
  );
}
