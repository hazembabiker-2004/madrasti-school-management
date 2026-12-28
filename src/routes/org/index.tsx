import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Award,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardCheck,
  GitBranch,
  GraduationCap,
  Network,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  CacheFreshness,
  ErrorState,
  FirstRunGuide,
  LoadingState,
  type FirstRunStep,
} from "@/components/app/states";
import { QuickActions, type QuickAction } from "@/components/app/dashboard-ui";
import { DaftarMascot } from "@/components/app/MosaicWelcome";
import { SpeechBubble, StampCircle, StatusChip } from "@/components/app/notebook";
import { MyDaySection } from "@/components/org/MyDaySection";
import { RequireOrg } from "@/components/org/RequireOrg";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { formatPercent, initials, sharePercent } from "@/lib/dashboard";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { orgHomeBundleOptions, prefetchForRole } from "@/lib/home-bundle";
import { roleFingerprint } from "@/lib/live-cache";
import { getOfflineUserId } from "@/lib/offline";
import { orgName, usePrefs } from "@/lib/prefs";
import { classifyMemberRole, dailyShortcuts } from "@/lib/role-nav";
import { useCtx, useOrgPerms, type Membership } from "@/lib/session";

export const Route = createFileRoute("/org/")({
  head: () => ({ meta: [{ title: "لوحة المؤسسة | مدرستي" }] }),
  component: OrgHomePage,
});

function OrgHomePage() {
  const { t } = useTranslation();
  return (
    <RequireOrg title={t("org.homeTitle")} subtitle={t("org.homeSubtitle")}>
      {(orgId, membership) => <OrgHome orgId={orgId} membership={membership} />}
    </RequireOrg>
  );
}

const SHORTCUT_ICONS: Record<string, LucideIcon> = {
  attendance: ClipboardCheck,
  timetable: CalendarDays,
  grades: Award,
  fees: Wallet,
  students: GraduationCap,
  enrollments: CalendarCheck,
  reports: ChartNoAxesColumn,
  notifications: Bell,
  users: Users,
  academics: BookOpen,
};

function OrgHome({ orgId, membership }: { orgId: string; membership: Membership }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const ctx = useCtx();
  const queryClient = useQueryClient();
  const canBranches = hasPerm(perms.rows, ORG_PERMS.branchesView);
  const canDepartments = hasPerm(perms.rows, ORG_PERMS.departmentsView);
  // One bundled, scope-isolated query (user+school+branch+role):
  // profile, branches and departments in parallel through the
  // deduplicated fetchers, painted instantly from the on-device
  // copies and refreshed in the background. Permission-gated parts
  // are not requested at all for roles that may not see them.
  const bundle = useQuery({
    ...orgHomeBundleOptions(
      {
        userId: ctx.data?.user_id ?? getOfflineUserId() ?? "",
        orgId,
        branchId: null,
        role: roleFingerprint(classifyMemberRole(perms.rows), perms.rows),
      },
      { branches: canBranches, departments: canDepartments },
    ),
    // Starts once permissions are known (instantly, from the saved
    // copy, on reopen): the scope key carries the permission
    // fingerprint and the gated parts, so starting earlier would
    // change the key when permissions land and refetch the profile
    // if it finished first — dedupe only shares in-flight work.
    enabled: Boolean(ctx.data?.user_id ?? getOfflineUserId()) && !perms.loading,
  });
  const bundleReady = Boolean(bundle.data?.profile.ok);
  useEffect(() => {
    if (!bundleReady || perms.loading || perms.error) return;
    return prefetchForRole(queryClient, orgId, perms.rows);
  }, [bundleReady, orgId, perms.error, perms.loading, perms.rows, queryClient]);

  if (perms.loading || bundle.isLoading) return <LoadingState variant="page" />;
  const profile = bundle.data?.profile;
  if (!profile?.ok)
    return <ErrorState title={t("org.profileError")} onRetry={() => void bundle.refetch()} />;
  const organization = profile.data.organization;
  if (!organization) return <ErrorState title={t("org.profileNotFound")} />;

  const branchesPart = bundle.data?.branches ?? null;
  const departmentsPart = bundle.data?.departments ?? null;
  const branchRows = branchesPart?.ok ? branchesPart.data : [];
  const departmentRows = departmentsPart?.ok ? departmentsPart.data : [];
  // First-run guide: only steps this member may actually act on, so the
  // guide never links into a page their role cannot open.
  const branchesReady = canBranches && Boolean(branchesPart?.ok);
  const departmentsReady = canDepartments && Boolean(departmentsPart?.ok);
  const firstRun =
    (branchesReady && branchRows.length === 0) || (departmentsReady && departmentRows.length === 0);
  const firstRunSteps: FirstRunStep[] = [
    { title: t("states.stepProfileTitle"), hint: t("states.stepProfileHint"), done: true },
  ];
  if (canBranches)
    firstRunSteps.push({
      title: t("states.stepBranchTitle"),
      hint: t("states.stepBranchHint"),
      done: branchesReady && branchRows.length > 0,
      action: (
        <Button asChild size="sm">
          <Link to="/org/branches">{t("org.newBranch")}</Link>
        </Button>
      ),
    });
  if (canDepartments)
    firstRunSteps.push({
      title: t("states.stepDepartmentTitle"),
      hint: t("states.stepDepartmentHint"),
      done: departmentsReady && departmentRows.length > 0,
      action: (
        <Button asChild size="sm" variant="outline">
          <Link to="/org/departments">{t("org.newDepartment")}</Link>
        </Button>
      ),
    });
  if (hasPerm(perms.rows, ORG_PERMS.usersCreate))
    firstRunSteps.push({
      title: t("states.stepUsersTitle"),
      hint: t("states.stepUsersHint"),
      action: (
        <Button asChild size="sm" variant="outline">
          <Link to="/org/users">{t("users.invite")}</Link>
        </Button>
      ),
    });

  return (
    <div className="space-y-6">
      <section className="notebook-surface ruled-paper ledger-margin relative overflow-hidden p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <div className="relative shrink-0">
            <DaftarMascot className="size-20" />
            <SpeechBubble className="absolute -top-3 start-full ms-1 whitespace-nowrap">
              {t("common.daftarHello")}
            </SpeechBubble>
          </div>
          <div className="min-w-56 flex-1">
            <StatusChip>
              {new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "ar-EG", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              }).format(new Date())}
            </StatusChip>
            <h2 className="mt-2 truncate text-2xl font-extrabold">{orgName(organization, lang)}</h2>
            <p className="text-sm text-muted-foreground" dir="ltr">
              {organization.slug}
            </p>
            <span className="mt-2 inline-block">
              <OrgStatusBadge status={organization.status} />
            </span>
          </div>
          <span
            className="grid size-12 shrink-0 place-items-center rounded-full bg-chip-green font-bold text-chip-green-foreground"
            aria-hidden
          >
            {initials(orgName(organization, lang))}
          </span>
          <StampCircle className="hidden lg:grid">{t("common.sudanStamp")}</StampCircle>
        </div>
      </section>

      {firstRun ? <FirstRunGuide steps={firstRunSteps} /> : null}

      {/* «لي/أبنائي» for student/guardian members; renders nothing
          for staff/admin without a self or child link. */}
      <MyDaySection orgId={orgId} membershipId={membership.membership_id} />

      {/* Daily work by role, one primary action: teacher attendance,
          finance fees, admin attendance/students -- never a generic
          «open profile» for everyone. Family members get no staff
          shortcuts; their section above carries the primary action. */}
      <QuickActions
        title={t("roleHome.dailyTitle")}
        actions={dailyShortcuts(perms.rows).map((shortcut): QuickAction => ({
          key: shortcut.key,
          icon: SHORTCUT_ICONS[shortcut.key] ?? ClipboardCheck,
          label: t(shortcut.labelKey),
          hint: t(shortcut.hintKey),
          to: shortcut.to,
          primary: shortcut.primary,
        }))}
      />

      <CacheFreshness
        dataUpdatedAt={bundle.dataUpdatedAt}
        isFetching={bundle.isFetching}
        hasData={Boolean(bundle.data)}
      />

      {(branchesPart && !branchesPart.ok) || (departmentsPart && !departmentsPart.ok) ? (
        <ErrorState title={t("org.profileError")} onRetry={() => void bundle.refetch()} />
      ) : canBranches || canDepartments ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {canBranches ? (
            <>
              <StatCard
                icon={GitBranch}
                label={t("org.branchesActive")}
                value={branchRows.filter((b) => b.status === "active").length}
                hint={
                  branchRows.length > 0
                    ? t("org.activeShare", {
                        percent: formatPercent(
                          sharePercent(
                            branchRows.filter((b) => b.status === "active").length,
                            branchRows.length,
                          ),
                          lang,
                        ),
                      })
                    : undefined
                }
              />
              <StatCard icon={GitBranch} label={t("org.branchesTotal")} value={branchRows.length} />
            </>
          ) : null}
          {canDepartments ? (
            <>
              <StatCard
                icon={Network}
                label={t("org.departmentsActive")}
                value={departmentRows.filter((d) => d.status === "active").length}
                hint={
                  departmentRows.length > 0
                    ? t("org.activeShare", {
                        percent: formatPercent(
                          sharePercent(
                            departmentRows.filter((d) => d.status === "active").length,
                            departmentRows.length,
                          ),
                          lang,
                        ),
                      })
                    : undefined
                }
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
    </div>
  );
}
