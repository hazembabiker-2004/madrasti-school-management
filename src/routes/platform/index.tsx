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

import {
  AttentionQueue,
  QuickActions,
  UpcomingList,
  type AttentionItem,
  type QuickAction,
  type UpcomingRow,
} from "@/components/app/dashboard-ui";
import { RequirePlatform } from "@/components/app/RequirePlatform";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { formatPercent, latest, seriesDelta, upcoming } from "@/lib/dashboard";
import { fmtDate, orgName, usePrefs } from "@/lib/prefs";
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
  const orgRows = orgs.data ?? [];
  const recent = latest(orgRows, (o) => o.created_at, 5);
  const maxGrowth = Math.max(1, ...(stats.data?.growth.map((g) => g.count) ?? [1]));
  const growthDelta = seriesDelta(stats.data?.growth ?? []);
  const growthAverage =
    stats.data && stats.data.growth.length > 0
      ? stats.data.growth.reduce((sum, g) => sum + g.count, 0) / stats.data.growth.length
      : null;

  // Attention queue and upcoming endings derive only from rows already
  // loaded above; while that list is loading or failed, neither renders,
  // so an all-clear is never claimed on missing data.
  const suspendedCount = orgRows.filter((o) => o.status === "suspended").length;
  const pastDueCount = orgRows.filter((o) => o.currentSubscription?.status === "past_due").length;
  const expiring = upcoming(
    orgRows.filter((o) => o.currentSubscription !== null),
    (o) => o.currentSubscription?.period_end,
    orgRows.length,
  ).filter((entry) => entry.days <= 30);
  const attention: AttentionItem[] = [
    ...(suspendedCount > 0
      ? [
          {
            key: "suspended",
            text: t("platform.attentionSuspended", { count: suspendedCount }),
            to: "/platform/organizations",
            action: t("platform.reviewOrganizations"),
            tone: "destructive" as const,
          },
        ]
      : []),
    ...(pastDueCount > 0
      ? [
          {
            key: "past-due",
            text: t("platform.attentionPastDue", { count: pastDueCount }),
            to: "/platform/organizations",
            action: t("platform.reviewOrganizations"),
            tone: "destructive" as const,
          },
        ]
      : []),
    ...(expiring.length > 0
      ? [
          {
            key: "expiring",
            text: t("platform.attentionExpiring", { count: expiring.length }),
            to: "/platform/organizations",
            action: t("platform.reviewOrganizations"),
            tone: "warning" as const,
          },
        ]
      : []),
  ];
  const upcomingRows: UpcomingRow[] = expiring.slice(0, 5).map(({ item: o, days }) => {
    const sub = o.currentSubscription;
    return {
      key: o.id,
      title: orgName(o, lang),
      subtitle: sub?.plan ? (lang === "ar" ? sub.plan.name_ar : sub.plan.name_en) : undefined,
      badge: sub ? t(`platform.subscriptionStatus.${sub.status}`) : undefined,
      badgeTone: sub?.status === "past_due" ? "destructive" : days <= 7 ? "warning" : undefined,
      dateLabel: fmtDate(sub?.period_end, lang),
      daysLabel:
        days === 0
          ? t("platform.endsToday")
          : days === 1
            ? t("platform.endsTomorrow")
            : t("platform.endsInDays", { count: days }),
      urgent: days <= 7,
      to: "/platform/organizations/$orgId",
      params: { orgId: o.id },
    };
  });
  const quickActions: QuickAction[] = [
    {
      key: "organizations",
      icon: Building2,
      label: t("platform.organizationsTitle"),
      hint: t("platform.organizationsHint"),
      to: "/platform/organizations",
    },
    ...(canManage
      ? [
          {
            key: "new-organization",
            icon: Plus,
            label: t("platform.newOrganization"),
            hint: t("platform.newOrganizationHint"),
            to: "/platform/organizations/new",
            primary: true,
          },
        ]
      : []),
  ];

  if (stats.isLoading) return <LoadingState />;
  if (stats.isError || !stats.data)
    return <ErrorState title={t("platform.statsError")} onRetry={() => void stats.refetch()} />;

  const s = stats.data;
  return (
    <div className="space-y-6">
      <QuickActions title={t("platform.quickActions")} actions={quickActions} />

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
        <section className="notebook-surface p-6">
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
          {growthDelta !== null || growthAverage !== null ? (
            <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm text-muted-foreground">
              {growthDelta !== null ? (
                <span>
                  {t("platform.growthDelta")}{" "}
                  <span dir="ltr" className="font-semibold tabular-nums text-foreground">
                    {formatPercent(growthDelta, lang, true)}
                  </span>
                </span>
              ) : null}
              {growthAverage !== null ? (
                <span>
                  {t("platform.growthAverage")}{" "}
                  <span className="font-semibold tabular-nums text-foreground">
                    {new Intl.NumberFormat(lang === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
                      maximumFractionDigits: 1,
                    }).format(growthAverage)}
                  </span>
                </span>
              ) : null}
            </p>
          ) : null}
        </section>

        <section className="notebook-surface p-6">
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

      {orgs.isSuccess ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <AttentionQueue
            title={t("platform.needsAttention")}
            items={attention}
            allClearTitle={t("platform.allClearTitle")}
            allClearHint={t("platform.allClearHint")}
          />
          <UpcomingList
            title={t("platform.upcomingTitle")}
            hint={t("platform.upcomingHint")}
            rows={upcomingRows}
            emptyTitle={t("platform.upcomingEmptyTitle")}
            emptyHint={t("platform.upcomingEmptyHint")}
          />
        </div>
      ) : null}
    </div>
  );
}
