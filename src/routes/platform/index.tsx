import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Archive,
  Building2,
  CalendarClock,
  CircleCheck,
  CirclePause,
  CreditCard,
  Plus,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { RequirePlatform } from "@/components/app/RequirePlatform";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { orgName, usePrefs } from "@/lib/prefs";
import { hasPlatformPerm, PLATFORM_PERMS } from "@/lib/platform";
import { organizationsOptions, platformStatsOptions } from "@/lib/platform-api";
import { useCtx } from "@/lib/session";

export const Route = createFileRoute("/platform/")({
  head: () => ({ meta: [{ title: "إدارة المنصة | مدرستي" }] }),
  component: PlatformPage,
});

function PlatformPage() {
  const { t } = useTranslation();
  return (
    <RequirePlatform title={t("platform.title")} subtitle={t("platform.subtitle")}>
      <PlatformContent />
    </RequirePlatform>
  );
}

function PlatformContent() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
  const stats = useQuery(platformStatsOptions);
  const orgs = useQuery(organizationsOptions);
  const canManage = hasPlatformPerm(ctx.data?.platform_permissions, PLATFORM_PERMS.manage);
  const recent = (orgs.data ?? []).slice(0, 5);
  const maxGrowth = Math.max(1, ...(stats.data?.growth.map((g) => g.count) ?? [1]));

  if (stats.isLoading) return <LoadingState />;
  if (stats.isError || !stats.data)
    return <ErrorState title={t("platform.statsError")} onRetry={() => void stats.refetch()} />;

  const s = stats.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline">
          <Link to="/platform/organizations">{t("platform.organizationsTitle")}</Link>
        </Button>
        {canManage ? (
          <Button asChild>
            <Link to="/platform/organizations/new">
              <Plus className="size-4" aria-hidden />
              {t("platform.newOrganization")}
            </Link>
          </Button>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Building2}
          label={t("platform.totalOrganizations")}
          value={s.total_organizations}
        />
        <StatCard
          icon={CircleCheck}
          label={t("platform.activeOrganizations")}
          value={s.active_organizations}
        />
        <StatCard
          icon={CirclePause}
          label={t("platform.suspendedOrganizations")}
          value={s.suspended_organizations}
          tone={s.suspended_organizations > 0 ? "destructive" : undefined}
        />
        <StatCard
          icon={Archive}
          label={t("platform.archivedOrganizations")}
          value={s.archived_organizations}
        />
        <StatCard
          icon={CreditCard}
          label={t("platform.activeSubscriptions")}
          value={s.active_subscriptions}
        />
        <StatCard
          icon={CalendarClock}
          label={t("platform.expiringSubscriptions")}
          value={s.expiring_subscriptions}
          hint={t("platform.expiringHint")}
          tone={s.expiring_subscriptions > 0 ? "warning" : undefined}
        />
        <StatCard icon={Users} label={t("platform.totalUsers")} value={s.total_users} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)]">
          <h2 className="font-bold">{t("platform.growth")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("platform.growthHint")}</p>
          <div className="mt-6 flex h-36 items-end gap-3" dir="ltr">
            {s.growth.map((g) => (
              <div key={g.month} className="flex flex-1 flex-col items-center gap-2">
                <span className="text-xs font-semibold">{g.count}</span>
                <div
                  className="w-full rounded-t-xl bg-primary/80"
                  style={{ height: `${Math.max(4, (g.count / maxGrowth) * 96)}px` }}
                  role="img"
                  aria-label={`${g.month}: ${g.count}`}
                />
                <span className="text-[11px] text-muted-foreground">{g.month}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)]">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-bold">{t("platform.organizationsTitle")}</h2>
            <Button asChild variant="ghost" size="sm">
              <Link to="/platform/organizations">{t("platform.organizationsTitle")}</Link>
            </Button>
          </div>
          {orgs.isLoading ? (
            <LoadingState />
          ) : orgs.isError ? (
            <ErrorState title={t("platform.listError")} onRetry={() => void orgs.refetch()} />
          ) : recent.length === 0 ? (
            <EmptyState
              title={t("platform.emptyTitle")}
              hint={t("platform.emptyHint")}
              action={
                canManage ? (
                  <Button asChild>
                    <Link to="/platform/organizations/new">{t("platform.newOrganization")}</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="divide-y">
              {recent.map((o) => (
                <li key={o.id}>
                  <Link
                    to="/platform/organizations/$orgId"
                    params={{ orgId: o.id }}
                    className="flex items-center justify-between gap-3 py-3 transition-colors hover:text-primary"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{orgName(o, lang)}</span>
                      <span className="block truncate text-sm text-muted-foreground" dir="ltr">
                        {o.slug}
                      </span>
                    </span>
                    <OrgStatusBadge status={o.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
