import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HeartHandshake } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/app/AppShell";
import { RequireAuth } from "@/components/app/RequireAuth";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { FamilyHome } from "@/components/family/FamilyHome";
import { Button } from "@/components/ui/button";
import { useCurrentOrg } from "@/lib/current-org";
import type { FamilySection, PortalLinkSummary } from "@/lib/family";
import { isFamilyUnavailable, portalLinksOptions } from "@/lib/family-api";
import { orgName, usePrefs } from "@/lib/prefs";
import { stripBidiControls } from "@/lib/notifications";

/**
 * Route gate for «أبنائي» / «صفحتي». A portal link grants no
 * organization membership, so this page must not sit behind the
 * membership gate (RequireOrg): discovery starts from
 * my_portal_links, exactly as in the Expo slice. A member account
 * keeps its current-organization context (and the permission-
 * filtered fallback reads inside FamilyHome); a pure family
 * account reaches its linked school(s) with no membership at all.
 * Several linked schools get an explicit chooser -- data from one
 * school is never shown under another's name.
 */
export function FamilyRouteGate({
  requestedStudentId,
  tab,
}: {
  requestedStudentId: string | null;
  tab: FamilySection;
}) {
  const { t } = useTranslation();
  return (
    <RequireAuth>
      <AppShell title={t("family.navLabel")} subtitle={t("family.childrenHint")}>
        <FamilyDiscovery requestedStudentId={requestedStudentId} tab={tab} />
      </AppShell>
    </RequireAuth>
  );
}

function FamilyDiscovery({
  requestedStudentId,
  tab,
}: {
  requestedStudentId: string | null;
  tab: FamilySection;
}) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const current = useCurrentOrg();
  const links = useQuery(portalLinksOptions());
  const [chosenOrgId, setChosenOrgId] = useState<string | null>(null);

  const organizations = useMemo(() => {
    const seen = new Map<string, PortalLinkSummary>();
    for (const link of links.data ?? []) {
      if (!seen.has(link.organizationId)) seen.set(link.organizationId, link);
    }
    return [...seen.values()];
  }, [links.data]);

  if (current.loading || links.isLoading) return <LoadingState variant="page" />;
  if (links.isError && !isFamilyUnavailable(links.error))
    return <ErrorState title={t("family.loadError")} onRetry={() => void links.refetch()} />;

  const membership = current.membership;
  // Prefer the school the person explicitly chose, then a linked
  // school, then the membership school (fallback reads), so a
  // guardian linked to a school they do not work at still lands
  // on their children.
  const orgId =
    organizations.find((org) => org.organizationId === chosenOrgId)?.organizationId ??
    organizations.find((org) => org.organizationId === membership?.organization_id)
      ?.organizationId ??
    organizations[0]?.organizationId ??
    membership?.organization_id ??
    null;

  if (!orgId) {
    const unavailable = links.isError && isFamilyUnavailable(links.error);
    return (
      <EmptyState
        title={t(unavailable ? "family.unavailableTitle" : "roleHome.notLinkedTitle")}
        hint={unavailable ? t("family.unavailableHint") : t("roleHome.notLinkedHint")}
        icon={HeartHandshake}
        action={
          <Button asChild className="min-h-14 text-lg">
            <Link to="/join">{t("family.haveCode")}</Link>
          </Button>
        }
      />
    );
  }

  const membershipId =
    membership && membership.organization_id === orgId ? membership.membership_id : null;

  return (
    <div className="space-y-4">
      {organizations.length > 1 ? (
        <nav aria-label={t("family.chooseSchool")} className="flex flex-wrap gap-2">
          {organizations.map((org) => (
            <Button
              key={org.organizationId}
              type="button"
              variant={org.organizationId === orgId ? "default" : "outline"}
              aria-current={org.organizationId === orgId ? "page" : undefined}
              className="min-h-12 text-base"
              onClick={() => setChosenOrgId(org.organizationId)}
            >
              {stripBidiControls(
                lang === "en" && org.organizationNameEn
                  ? org.organizationNameEn
                  : org.organizationName,
              )}
            </Button>
          ))}
        </nav>
      ) : organizations.length === 1 && membershipId === null ? (
        <p className="text-lg font-bold leading-7">
          {stripBidiControls(
            lang === "en" && organizations[0]?.organizationNameEn
              ? organizations[0].organizationNameEn
              : (organizations[0]?.organizationName ?? ""),
          )}
        </p>
      ) : membership ? (
        <p className="sr-only">{orgName(membership, lang)}</p>
      ) : null}
      <FamilyHome
        key={orgId}
        orgId={orgId}
        membershipId={membershipId}
        requestedStudentId={requestedStudentId}
        tab={tab}
      />
    </div>
  );
}
