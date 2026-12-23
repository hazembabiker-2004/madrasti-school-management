import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { RequirePlatform } from "@/components/app/RequirePlatform";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { OrgStatusBadge, SubscriptionStatusBadge } from "@/components/platform/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fmtDate, orgName, pickName, usePrefs } from "@/lib/prefs";
import {
  filterOrganizations,
  hasPlatformPerm,
  ORG_STATUSES,
  PLATFORM_PERMS,
  type OrgSort,
} from "@/lib/platform";
import { organizationsOptions } from "@/lib/platform-api";
import { PAGE_SIZE, useCtx } from "@/lib/session";

export const Route = createFileRoute("/platform/organizations/")({
  head: () => ({ meta: [{ title: "المؤسسات | مدرستي" }] }),
  component: OrganizationsPage,
});

function OrganizationsPage() {
  const { t } = useTranslation();
  return (
    <RequirePlatform
      title={t("platform.organizationsTitle")}
      subtitle={t("platform.organizationsSubtitle")}
    >
      <OrganizationsContent />
    </RequirePlatform>
  );
}

function OrganizationsContent() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
  const orgs = useQuery(organizationsOptions);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState<OrgSort>("created_desc");
  const [page, setPage] = useState(1);
  const canManage = hasPlatformPerm(ctx.data?.platform_permissions, PLATFORM_PERMS.manage);

  const filtered = useMemo(
    () => filterOrganizations(orgs.data ?? [], query, status, sort),
    [orgs.data, query, status, sort],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const resetPage = () => setPage(1);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              resetPage();
            }}
            placeholder={t("platform.searchPlaceholder")}
            aria-label={t("platform.searchPlaceholder")}
            className="ps-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            resetPage();
          }}
        >
          <SelectTrigger className="w-44" aria-label={t("platform.colStatus")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("platform.allStatuses")}</SelectItem>
            {ORG_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`platform.orgStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={sort}
          onValueChange={(v) => {
            setSort(v as OrgSort);
            resetPage();
          }}
        >
          <SelectTrigger className="w-44" aria-label={t("platform.sortCreatedDesc")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="created_desc">{t("platform.sortCreatedDesc")}</SelectItem>
            <SelectItem value="created_asc">{t("platform.sortCreatedAsc")}</SelectItem>
            <SelectItem value="name_asc">{t("platform.sortNameAsc")}</SelectItem>
            <SelectItem value="name_desc">{t("platform.sortNameDesc")}</SelectItem>
          </SelectContent>
        </Select>
        {canManage ? (
          <Button asChild className="ms-auto">
            <Link to="/platform/organizations/new">
              <Plus className="size-4" aria-hidden />
              {t("platform.newOrganization")}
            </Link>
          </Button>
        ) : null}
      </div>

      {orgs.isLoading ? (
        <LoadingState />
      ) : orgs.isError ? (
        <ErrorState title={t("platform.listError")} onRetry={() => void orgs.refetch()} />
      ) : filtered.length === 0 ? (
        query || status !== "all" ? (
          <EmptyState title={t("platform.emptySearchTitle")} hint={t("platform.emptySearchHint")} />
        ) : (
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
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("platform.resultsCount", { count: filtered.length })}
          </p>
          <div className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--shadow-card)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("platform.colOrganization")}</TableHead>
                  <TableHead>{t("platform.colStatus")}</TableHead>
                  <TableHead>{t("platform.colPlan")}</TableHead>
                  <TableHead>{t("platform.colSubscription")}</TableHead>
                  <TableHead>{t("platform.colCreated")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <Link
                        to="/platform/organizations/$orgId"
                        params={{ orgId: o.id }}
                        className="font-semibold transition-colors hover:text-primary"
                      >
                        {orgName(o, lang)}
                      </Link>
                      <span className="block text-xs text-muted-foreground" dir="ltr">
                        {o.slug}
                      </span>
                    </TableCell>
                    <TableCell>
                      <OrgStatusBadge status={o.status} />
                    </TableCell>
                    <TableCell>
                      {o.currentSubscription?.plan
                        ? pickName(o.currentSubscription.plan, lang)
                        : t("platform.noPlan")}
                    </TableCell>
                    <TableCell>
                      {o.currentSubscription ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <SubscriptionStatusBadge status={o.currentSubscription.status} />
                          <span className="text-xs text-muted-foreground">
                            {t("platform.until", {
                              date: fmtDate(o.currentSubscription.period_end, lang),
                            })}
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{fmtDate(o.created_at, lang)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {pages > 1 ? (
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="outline"
                size="sm"
                disabled={safePage <= 1}
                onClick={() => setPage(safePage - 1)}
              >
                {t("platform.prevPage")}
              </Button>
              <span className="text-sm text-muted-foreground">
                {t("platform.pageOf", { page: safePage, pages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage >= pages}
                onClick={() => setPage(safePage + 1)}
              >
                {t("platform.nextPage")}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
