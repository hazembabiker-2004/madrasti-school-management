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
  TrendingUp,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  AttentionQueue,
  DeltaChip,
  MiniBars,
  Panel,
  PanelHeader,
  QuickActions,
  UpcomingList,
  type AttentionItem,
  type QuickAction,
} from "@/components/app/dashboard-ui";
import { RequirePlatform } from "@/components/app/RequirePlatform";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { initials, seriesDelta, sharePercent, upcoming } from "@/lib/dashboard";
import { fmtDate, orgName, pickName, usePrefs } from "@/lib/prefs";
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
  const { t, i18n } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
  const stats = useQuery(platformStatsOptions);
  const orgs = useQuery(organizationsOptions);
  // create_organization requires manage AND view; gate the create entry on both.
  const canCreate =
    hasPlatformPerm(ctx.data?.platform_permissions, PLATFORM_PERMS.manage) &&
    hasPlatformPerm(ctx.data?.platform_permissions, PLATFORM_PERMS.view);
  const rows = orgs.data ?? [];
  const recent = rows.slice(0, 5);
  const formatValue = (value: number) =>
    new Intl.NumberFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      maximumFractionDigits: 1,
    }).format(value);
  const shareLabel = (part: number, total: number) =>
    t("dash.shareOfOrganizations", {
      percent: formatValue(Math.round(sharePercent(part, total))),
    });

  // Gate every derived surface (KPI, attention, upcoming) on both queries so a
  // pending/failed organizations list can never render a false all-clear,
  // empty upcoming list, or zero counts.
  if (stats.isLoading || orgs.isLoading) return <LoadingState />;
  if (stats.isError || !stats.data || orgs.isError)
    return (
      <ErrorState
        title={t(stats.isError || !stats.data ? "platform.statsError" : "platform.listError")}
        onRetry={() => {
          void stats.refetch();
          void orgs.refetch();
        }}
      />
    );

  const s = stats.data;
  const attention: AttentionItem[] = [];
  if (s.suspended_organizations > 0)
    attention.push({
      key: "suspended",
      text: t("dash.attentionSuspended", { count: s.suspended_organizations }),
      to: "/platform/organizations",
      action: t("dash.reviewSuspended"),
      tone: "destructive",
    });
  if (s.expiring_subscriptions > 0)
    attention.push({
      key: "expiring",
      text: t("dash.attentionExpiring", { count: s.expiring_subscriptions }),
      to: "/platform/organizations",
      action: t("dash.reviewExpiring"),
      tone: "warning",
    });
  const withoutSubscription = rows.filter(
    (o) => o.status === "active" && !o.currentSubscription,
  ).length;
  if (withoutSubscription > 0)
    attention.push({
      key: "no-subscription",
      text: t("dash.attentionNoSubscription", { count: withoutSubscription }),
      to: "/platform/organizations",
      action: t("dash.reviewNoSubscription"),
      tone: "warning",
    });
  const pastDue = rows.filter((o) => o.currentSubscription?.status === "past_due").length;
  if (pastDue > 0)
    attention.push({
      key: "past-due",
      text: t("dash.attentionPastDue", { count: pastDue }),
      to: "/platform/organizations",
      action: t("dash.reviewPastDue"),
      tone: "destructive",
    });

  const renewals = upcoming(
    rows.filter((o) => o.currentSubscription),
    (o) => o.currentSubscription?.period_end,
    5,
  ).map(({ item: o, days }) => ({
    key: o.id,
    title: orgName(o, lang),
    subtitle: o.currentSubscription?.plan ? pickName(o.currentSubscription.plan, lang) : o.slug,
    badge: o.currentSubscription
      ? t(`platform.subscriptionStatus.${o.currentSubscription.status}`)
      : undefined,
    badgeTone:
      o.currentSubscription?.status === "past_due"
        ? ("destructive" as const)
        : o.currentSubscription?.status === "trialing"
          ? ("warning" as const)
          : undefined,
    dateLabel: fmtDate(o.currentSubscription?.period_end, lang),
    daysLabel:
      days === 0
        ? t("dash.renewsToday")
        : days === 1
          ? t("dash.renewsTomorrow")
          : t("dash.renewsInDays", { count: days }),
    urgent: days <= 30,
    to: "/platform/organizations/$orgId",
    params: { orgId: o.id },
  }));

  const actions: QuickAction[] = [
    ...(canCreate
      ? [
          {
            key: "new",
            icon: Plus,
            label: t("platform.newOrganization"),
            hint: t("dash.newOrganizationHint"),
            to: "/platform/organizations/new",
            primary: true,
          } satisfies QuickAction,
        ]
      : []),
    {
      key: "organizations",
      icon: Building2,
      label: t("platform.organizationsTitle"),
      hint: t("dash.organizationsHint"),
      to: "/platform/organizations",
    },
  ];

  return (
    <div className="space-y-6">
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
          share={sharePercent(s.active_organizations, s.total_organizations)}
          shareLabel={shareLabel(s.active_organizations, s.total_organizations)}
          hint={shareLabel(s.active_organizations, s.total_organizations)}
        />
        <StatCard
          icon={CreditCard}
          label={t("platform.activeSubscriptions")}
          value={s.active_subscriptions}
          share={sharePercent(s.active_subscriptions, s.total_organizations)}
          shareLabel={shareLabel(s.active_subscriptions, s.total_organizations)}
          hint={shareLabel(s.active_subscriptions, s.total_organizations)}
        />
        <StatCard
          icon={CalendarClock}
          label={t("platform.expiringSubscriptions")}
          value={s.expiring_subscriptions}
          hint={t("platform.expiringHint")}
          tone={s.expiring_subscriptions > 0 ? "warning" : undefined}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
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
        <StatCard icon={Users} label={t("platform.totalUsers")} value={s.total_users} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <Panel className="xl:col-span-3">
          <PanelHeader
            icon={TrendingUp}
            title={t("platform.growth")}
            hint={t("platform.growthHint")}
            action={
              <span className="flex items-center gap-2">
                <span className="text-xs leading-5 text-muted-foreground">
                  {t("dash.newOrganizationsVsLastMonth")}
                </span>
                <DeltaChip
                  value={seriesDelta(s.growth)}
                  label={t("dash.newOrganizationsVsLastMonth")}
                />
              </span>
            }
          />
          <MiniBars
            points={s.growth.map((g) => ({ label: g.month, count: g.count }))}
            averageLabel={t("dash.monthlyAverage")}
            formatValue={formatValue}
          />
        </Panel>
        <div className="xl:col-span-2">
          <AttentionQueue
            title={t("org.needsAttention")}
            items={attention}
            allClearTitle={t("dash.allClear")}
            allClearHint={t("dash.allClearHint")}
          />
        </div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <Panel className="xl:col-span-3">
          <PanelHeader
            icon={Building2}
            title={t("dash.latestOrganizations")}
            action={
              <Button asChild variant="ghost" size="sm" className="min-h-11 px-4">
                <Link to="/platform/organizations">{t("dash.viewAll")}</Link>
              </Button>
            }
          />
          {recent.length === 0 ? (
            <EmptyState
              title={t("platform.emptyTitle")}
              hint={t("platform.emptyHint")}
              action={
                canCreate ? (
                  <Button asChild className="min-h-11 px-4">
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
                    className="flex items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-sm font-bold text-accent-foreground">
                      {initials(orgName(o, lang))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold leading-6">
                        {orgName(o, lang)}
                      </span>
                      <span className="block truncate text-sm text-muted-foreground" dir="ltr">
                        {o.slug}
                      </span>
                    </span>
                    <span className="hidden shrink-0 text-sm text-muted-foreground sm:block">
                      {o.currentSubscription?.plan
                        ? pickName(o.currentSubscription.plan, lang)
                        : t("platform.noPlan")}
                    </span>
                    <OrgStatusBadge status={o.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <div className="space-y-6 xl:col-span-2">
          <UpcomingList
            title={t("dash.upcoming")}
            hint={t("dash.upcomingHint")}
            rows={renewals}
            emptyTitle={t("dash.noUpcoming")}
            emptyHint={t("dash.noUpcomingHint")}
          />
          <QuickActions title={t("org.quickActions")} actions={actions} />
        </div>
      </div>
    </div>
  );
}
