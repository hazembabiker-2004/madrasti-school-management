import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  BookOpenCheck,
  Building2,
  ClipboardCheck,
  CreditCard,
  GitBranch,
  GraduationCap,
  Network,
  Settings2,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  AttentionQueue,
  Panel,
  QuickActions,
  UpcomingList,
  type AttentionItem,
  type QuickAction,
} from "@/components/app/dashboard-ui";
import { ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { initials, latest, sharePercent } from "@/lib/dashboard";
import { hasPerm, hasPermAll, ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions, orgProfileOptions } from "@/lib/org-api";
import { fmtDate, orgName, usePrefs } from "@/lib/prefs";
import { useOrgPerms } from "@/lib/session";

export const Route = createFileRoute("/org/")({
  head: () => ({ meta: [{ title: "لوحة المؤسسة | مدرستي" }] }),
  component: OrgHomePage,
});

function OrgHomePage() {
  const { t } = useTranslation();
  return (
    <RequireOrg title={t("org.homeTitle")} subtitle={t("org.homeSubtitle")}>
      {(orgId) => <OrgHome orgId={orgId} />}
    </RequireOrg>
  );
}

function OrgHome({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const profile = useQuery(orgProfileOptions(orgId));
  const canBranches = hasPerm(perms.rows, ORG_PERMS.branchesView);
  const canDepartments = hasPerm(perms.rows, ORG_PERMS.departmentsView);
  const branches = useQuery({ ...branchesOptions(orgId), enabled: canBranches });
  const departments = useQuery({ ...departmentsOptions(orgId), enabled: canDepartments });

  if (perms.loading || profile.isLoading) return <LoadingState />;
  if (profile.isError)
    return <ErrorState title={t("org.profileError")} onRetry={() => void profile.refetch()} />;
  const organization = profile.data?.organization;
  if (!organization) return <ErrorState title={t("org.profileNotFound")} />;

  // Gate KPI/attention/latest on the unit queries too: while they load or fail,
  // counts would read as false zeros and the queue as a false all-clear.
  if ((canBranches && branches.isLoading) || (canDepartments && departments.isLoading))
    return <LoadingState />;
  if ((canBranches && branches.isError) || (canDepartments && departments.isError))
    return (
      <ErrorState
        title={t("org.listError")}
        onRetry={() => {
          void branches.refetch();
          void departments.refetch();
        }}
      />
    );

  const branchRows = branches.data ?? [];
  const departmentRows = departments.data ?? [];
  const activeBranches = branchRows.filter((b) => b.status === "active").length;
  const activeDepartments = departmentRows.filter((d) => d.status === "active").length;
  const formatValue = (value: number) =>
    new Intl.NumberFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      maximumFractionDigits: 1,
    }).format(value);
  const shareLabel =
    (key: "dash.shareOfBranches" | "dash.shareOfDepartments") => (part: number, total: number) =>
      t(key, { percent: formatValue(Math.round(sharePercent(part, total))) });

  const canCreateBranch = hasPermAll(perms.rows, ORG_PERMS.branchesCreate);
  const canCreateDepartment = hasPermAll(perms.rows, ORG_PERMS.departmentsManage);
  const attention: AttentionItem[] = [];
  if (canBranches && branchRows.length === 0)
    attention.push({
      key: "no-branches",
      text: t("org.noBranchesYet"),
      to: "/org/branches",
      action: canCreateBranch ? t("org.newBranch") : t("dash.reviewBranches"),
      tone: "warning",
    });
  if (canDepartments && departmentRows.length === 0)
    attention.push({
      key: "no-departments",
      text: t("org.noDepartmentsYet"),
      to: "/org/departments",
      action: canCreateDepartment ? t("org.newDepartment") : t("dash.reviewDepartments"),
      tone: "warning",
    });
  const inactiveBranches = branchRows.filter((b) => b.status === "inactive").length;
  if (canBranches && inactiveBranches > 0)
    attention.push({
      key: "inactive-branches",
      text: t("dash.attentionInactiveBranches", { count: inactiveBranches }),
      to: "/org/branches",
      action: t("dash.reviewBranches"),
      tone: "warning",
    });
  const inactiveDepartments = departmentRows.filter((d) => d.status === "inactive").length;
  if (canDepartments && inactiveDepartments > 0)
    attention.push({
      key: "inactive-departments",
      text: t("dash.attentionInactiveDepartments", { count: inactiveDepartments }),
      to: "/org/departments",
      action: t("dash.reviewDepartments"),
      tone: "warning",
    });

  const additions = latest(
    [
      ...(canBranches
        ? branchRows.map((b) => ({
            key: `branch-${b.id}`,
            title: b.name,
            subtitle: t("dash.branch"),
            createdAt: b.created_at,
            to: "/org/branches",
          }))
        : []),
      ...(canDepartments
        ? departmentRows.map((d) => ({
            key: `department-${d.id}`,
            title: d.name,
            subtitle: t("dash.department"),
            createdAt: d.created_at,
            to: "/org/departments",
          }))
        : []),
    ],
    (item) => item.createdAt,
    5,
  ).map((item) => ({
    key: item.key,
    title: item.title,
    subtitle: item.subtitle,
    dateLabel: fmtDate(item.createdAt, lang),
    daysLabel: "",
    to: item.to,
  }));

  const actions: QuickAction[] = [
    {
      key: "profile",
      icon: Settings2,
      label: t("org.openProfile"),
      hint: t("dash.openProfileHint"),
      to: "/org/profile",
    },
    ...(canBranches
      ? [
          {
            key: "branches",
            icon: GitBranch,
            label: t("org.openBranches"),
            hint: t("dash.openBranchesHint"),
            to: "/org/branches",
          } satisfies QuickAction,
        ]
      : []),
    ...(canDepartments
      ? [
          {
            key: "departments",
            icon: Network,
            label: t("org.openDepartments"),
            hint: t("dash.openDepartmentsHint"),
            to: "/org/departments",
          } satisfies QuickAction,
        ]
      : []),
    ...(hasPerm(perms.rows, ORG_PERMS.usersView)
      ? [
          {
            key: "users",
            icon: Users,
            label: t("dash.openUsers"),
            hint: t("dash.openUsersHint"),
            to: "/org/users",
          } satisfies QuickAction,
        ]
      : []),
    ...(hasPerm(perms.rows, ORG_PERMS.academicsView)
      ? [
          {
            key: "academics",
            icon: BookOpenCheck,
            label: t("dash.openAcademics"),
            hint: t("dash.openAcademicsHint"),
            to: "/org/academics",
          } satisfies QuickAction,
        ]
      : []),
    ...(hasPerm(perms.rows, ORG_PERMS.studentsView)
      ? [
          {
            key: "students",
            icon: GraduationCap,
            label: t("dash.openStudents"),
            hint: t("dash.openStudentsHint"),
            to: "/org/students",
          } satisfies QuickAction,
        ]
      : []),
    ...(hasPerm(perms.rows, ORG_PERMS.attendanceView)
      ? [
          {
            key: "attendance",
            icon: ClipboardCheck,
            label: t("dash.openAttendance"),
            hint: t("dash.openAttendanceHint"),
            to: "/org/attendance",
          } satisfies QuickAction,
        ]
      : []),
    ...(hasPerm(perms.rows, ORG_PERMS.subscriptionsView)
      ? [
          {
            key: "subscription",
            icon: CreditCard,
            label: t("dash.openSubscription"),
            hint: t("dash.openSubscriptionHint"),
            to: "/org/subscription",
          } satisfies QuickAction,
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <Panel className="bg-gradient-to-bl from-card via-card to-accent/60">
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid size-14 shrink-0 place-items-center rounded-3xl bg-primary text-lg font-bold text-primary-foreground shadow-[var(--shadow-card)]">
            {initials(orgName(organization, lang)) || <Building2 className="size-6" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-2xl font-bold leading-8">{orgName(organization, lang)}</h2>
            <p className="text-sm text-muted-foreground" dir="ltr">
              {organization.slug}
            </p>
            <ul className="mt-3 flex flex-wrap gap-2 text-xs font-medium text-muted-foreground">
              {[organization.country_code, organization.currency_code, organization.timezone].map(
                (meta) => (
                  <li key={meta} className="rounded-full bg-muted px-2.5 py-1" dir="ltr">
                    {meta}
                  </li>
                ),
              )}
            </ul>
          </div>
          <span className="ms-auto shrink-0">
            <OrgStatusBadge status={organization.status} />
          </span>
        </div>
      </Panel>

      {canBranches || canDepartments ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {canBranches ? (
            <>
              <StatCard
                icon={GitBranch}
                label={t("org.branchesActive")}
                value={activeBranches}
                share={sharePercent(activeBranches, branchRows.length)}
                shareLabel={shareLabel("dash.shareOfBranches")(activeBranches, branchRows.length)}
                hint={shareLabel("dash.shareOfBranches")(activeBranches, branchRows.length)}
              />
              <StatCard icon={GitBranch} label={t("org.branchesTotal")} value={branchRows.length} />
            </>
          ) : null}
          {canDepartments ? (
            <>
              <StatCard
                icon={Network}
                label={t("org.departmentsActive")}
                value={activeDepartments}
                share={sharePercent(activeDepartments, departmentRows.length)}
                shareLabel={shareLabel("dash.shareOfDepartments")(
                  activeDepartments,
                  departmentRows.length,
                )}
                hint={shareLabel("dash.shareOfDepartments")(
                  activeDepartments,
                  departmentRows.length,
                )}
              />
              <StatCard
                icon={Network}
                label={t("org.departmentsTotal")}
                value={departmentRows.length}
              />
            </>
          ) : null}
        </div>
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <QuickActions title={t("org.quickActions")} actions={actions} />
        </div>
        <div className="space-y-6 xl:col-span-2">
          <AttentionQueue
            title={t("org.needsAttention")}
            items={attention}
            allClearTitle={t("dash.allClear")}
            allClearHint={t("dash.allClearHint")}
          />
          <UpcomingList
            title={t("dash.latestAdditions")}
            hint={t("dash.latestAdditionsHint")}
            rows={additions}
            emptyTitle={t("dash.noAdditions")}
            emptyHint={t("dash.noAdditionsHint")}
          />
        </div>
      </div>
    </div>
  );
}
