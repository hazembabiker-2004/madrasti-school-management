import { Building2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCurrentOrg } from "@/lib/current-org";
import { orgName, usePrefs } from "@/lib/prefs";

/**
 * Persistent tenant identity in the sidebar, with a switcher when the
 * person belongs to more than one organization.
 */
export function OrgSwitcher() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const { membership, memberships, setOrg } = useCurrentOrg();

  if (!membership) return null;

  if (memberships.length < 2) {
    return (
      <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-sidebar-accent/60 px-3 py-2.5">
        <Building2 className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{orgName(membership, lang)}</span>
          <span className="block truncate text-xs opacity-60" dir="ltr">
            {membership.slug}
          </span>
        </span>
      </div>
    );
  }

  return (
    <div className="mx-3 mb-2">
      <Select value={membership.organization_id} onValueChange={setOrg}>
        <SelectTrigger
          aria-label={t("org.switchOrganization")}
          className="w-full border-sidebar-border bg-sidebar-accent/60 text-sidebar-foreground"
        >
          <Building2 className="size-4 shrink-0" aria-hidden />
          <SelectValue>{orgName(membership, lang)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {memberships.map((m) => (
            <SelectItem key={m.membership_id} value={m.organization_id}>
              {orgName(m, lang)}
              {m.status !== "active" ? ` · ${t(`platform.orgStatus.${m.status}`)}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
