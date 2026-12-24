import { Link } from "@tanstack/react-router";
import { Building2, ShieldAlert } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { useCurrentOrg } from "@/lib/current-org";
import { hasPerm, type OrgPerm } from "@/lib/org";
import { useOrgPerms, type Membership } from "@/lib/session";

/**
 * Interface gate for organization pages. The caller must belong to the
 * current organization; `perm` additionally requires one of the listed
 * organization permissions. Hiding is not security: RLS policies and the
 * column grants re-check the same rules in the database.
 */
export function RequireOrg({
  title,
  subtitle,
  perm,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  perm?: OrgPerm | readonly OrgPerm[] | undefined;
  children: (orgId: string, membership: Membership) => ReactNode;
}) {
  return (
    <RequireAuth>
      <OrgGate title={title} subtitle={subtitle} perm={perm}>
        {children}
      </OrgGate>
    </RequireAuth>
  );
}

function OrgGate({
  title,
  subtitle,
  perm,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  perm?: OrgPerm | readonly OrgPerm[] | undefined;
  children: (orgId: string, membership: Membership) => ReactNode;
}) {
  const { t } = useTranslation();
  const { loading, error, membership, refetch } = useCurrentOrg();

  return (
    <AppShell title={title} {...(subtitle ? { subtitle } : {})}>
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState title={t("dashboard.contextError")} onRetry={refetch} />
      ) : !membership ? (
        <EmptyState
          title={t("org.noOrganization")}
          hint={t("org.noOrganizationHint")}
          action={
            <Button asChild variant="outline">
              <Link to="/dashboard">{t("nav.dashboard")}</Link>
            </Button>
          }
        />
      ) : membership.status !== "active" ? (
        <Denied
          title={t("org.organizationNotActive")}
          hint={t("org.organizationNotActiveHint", {
            status: t(`platform.orgStatus.${membership.status}`),
          })}
        />
      ) : perm ? (
        // Keyed by organization: switching organization remounts the page, so
        // form state, filters and unsaved drafts from the previous
        // organization can never be shown — or saved — under the new one.
        <Fragment key={membership.organization_id}>
          <PermGate orgId={membership.organization_id} membership={membership} perm={perm}>
            {children}
          </PermGate>
        </Fragment>
      ) : (
        <Fragment key={membership.organization_id}>
          {children(membership.organization_id, membership)}
        </Fragment>
      )}
    </AppShell>
  );
}

function PermGate({
  orgId,
  membership,
  perm,
  children,
}: {
  orgId: string;
  membership: Membership;
  perm: OrgPerm | readonly OrgPerm[];
  children: (orgId: string, membership: Membership) => ReactNode;
}) {
  const { t } = useTranslation();
  const perms = useOrgPerms(orgId);
  const wanted = Array.isArray(perm) ? perm : [perm];

  if (perms.loading) return <LoadingState />;
  if (perms.error)
    return (
      <ErrorState title={t("org.permissionsError")} onRetry={() => window.location.reload()} />
    );
  if (!wanted.some((p) => hasPerm(perms.rows, p)))
    return <Denied title={t("org.noAccess")} hint={t("org.noAccessHint")} />;
  return <>{children(orgId, membership)}</>;
}

function Denied({ title, hint }: { title: string; hint: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
        <ShieldAlert className="size-5" aria-hidden />
      </span>
      <p className="font-semibold">{title}</p>
      <p className="max-w-md text-sm leading-6 text-muted-foreground">{hint}</p>
      <Button asChild variant="outline">
        <Link to="/dashboard">
          <Building2 className="size-4" aria-hidden />
          {t("nav.dashboard")}
        </Link>
      </Button>
    </div>
  );
}
