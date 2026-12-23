import { createFileRoute, Link } from "@tanstack/react-router";
import { Building2, KeyRound, TriangleAlert, UserRound, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCurrentOrgStore } from "@/lib/current-org";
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
    <section className="rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)]">
      <h2 className="mb-4 flex items-center gap-2 font-bold">
        <span className="grid size-9 place-items-center rounded-xl bg-accent text-accent-foreground">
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
          {data.needs_setup ? (
            <section className="rounded-3xl border border-warning/40 bg-card p-6 shadow-[var(--shadow-card)]">
              <h2 className="flex items-center gap-2 font-bold">
                <TriangleAlert className="size-5 text-warning" aria-hidden />
                {t("dashboard.needsAttention")}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {t("dashboard.setupNeeded")}
              </p>
              <Button asChild className="mt-4">
                <Link to="/setup">{t("dashboard.openSetup")}</Link>
              </Button>
            </section>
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
                      className="block rounded-2xl border bg-background p-5 transition-shadow hover:shadow-[var(--shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <p className="font-bold">{orgName(m, lang)}</p>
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

          <Card icon={Zap} title={t("dashboard.quickActions")}>
            <div className="flex flex-wrap gap-3">
              {data.needs_setup ? (
                <Button asChild>
                  <Link to="/setup">{t("dashboard.openSetup")}</Link>
                </Button>
              ) : null}
              {hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.view) ? (
                <>
                  <Button asChild variant="outline">
                    <Link to="/platform">{t("nav.platformHome")}</Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link to="/platform/organizations">{t("nav.organizations")}</Link>
                  </Button>
                </>
              ) : null}
              {hasPlatformPerm(data.platform_permissions, PLATFORM_PERMS.manage) ? (
                <Button asChild>
                  <Link to="/platform/organizations/new">{t("nav.newOrganization")}</Link>
                </Button>
              ) : null}
              {data.memberships.length > 0 ? (
                <Button asChild variant="outline">
                  <Link to="/org">{t("nav.orgHome")}</Link>
                </Button>
              ) : null}
            </div>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
