import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Building2, GitBranch, Network, Settings2, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  ErrorState,
  FirstRunGuide,
  LoadingState,
  type FirstRunStep,
} from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { OrgStatusBadge, StatCard } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { branchesOptions, departmentsOptions, orgProfileOptions } from "@/lib/org-api";
import { orgName, usePrefs } from "@/lib/prefs";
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
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const perms = useOrgPerms(orgId);
  const profile = useQuery(orgProfileOptions(orgId));
  const canBranches = hasPerm(perms.rows, ORG_PERMS.branchesView);
  const canDepartments = hasPerm(perms.rows, ORG_PERMS.departmentsView);
  const branches = useQuery({ ...branchesOptions(orgId), enabled: canBranches });
  const departments = useQuery({ ...departmentsOptions(orgId), enabled: canDepartments });

  if (perms.loading || profile.isLoading) return <LoadingState variant="page" />;
  if (profile.isError)
    return <ErrorState title={t("org.profileError")} onRetry={() => void profile.refetch()} />;
  const organization = profile.data?.organization;
  if (!organization) return <ErrorState title={t("org.profileNotFound")} />;

  const branchRows = branches.data ?? [];
  const departmentRows = departments.data ?? [];
  // First-run guide: only steps this member may actually act on, so the
  // guide never links into a page their role cannot open.
  const branchesReady = canBranches && !branches.isLoading;
  const departmentsReady = canDepartments && !departments.isLoading;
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
      <section className="notebook-surface p-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="stamp-outline grid size-11 place-items-center text-primary">
            <Building2 className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold">{orgName(organization, lang)}</h2>
            <p className="text-sm text-muted-foreground" dir="ltr">
              {organization.slug}
            </p>
          </div>
          <span className="ms-auto">
            <OrgStatusBadge status={organization.status} />
          </span>
        </div>
      </section>

      {firstRun ? <FirstRunGuide steps={firstRunSteps} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {canBranches ? (
          <>
            <StatCard
              icon={GitBranch}
              label={t("org.branchesActive")}
              value={branchRows.filter((b) => b.status === "active").length}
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
            />
            <StatCard
              icon={Network}
              label={t("org.departmentsTotal")}
              value={departmentRows.length}
            />
          </>
        ) : null}
      </div>

      <section className="notebook-surface p-6">
        <h2 className="mb-4 flex items-center gap-2 font-bold">
          <span className="stamp-outline grid size-9 place-items-center text-primary">
            <Zap className="size-4" aria-hidden />
          </span>
          {t("org.quickActions")}
        </h2>
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="outline">
            <Link to="/org/profile">
              <Settings2 className="size-4" aria-hidden />
              {t("org.openProfile")}
            </Link>
          </Button>
          {canBranches ? (
            <Button asChild variant="outline">
              <Link to="/org/branches">
                <GitBranch className="size-4" aria-hidden />
                {t("org.openBranches")}
              </Link>
            </Button>
          ) : null}
          {canDepartments ? (
            <Button asChild variant="outline">
              <Link to="/org/departments">
                <Network className="size-4" aria-hidden />
                {t("org.openDepartments")}
              </Link>
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
