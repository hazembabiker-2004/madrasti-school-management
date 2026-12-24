import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Search, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ORG_PERMS } from "@/lib/org";
import { AUDIT_ENTITY_TYPES, shortId, splitAuditAction } from "@/lib/phase5";
import { activityOptions, auditOptions } from "@/lib/phase5-api";
import { PAGE_SIZE } from "@/lib/session";

export const Route = createFileRoute("/org/audit")({
  head: () => ({ meta: [{ title: "سجل التدقيق والنشاط | مدرستي" }] }),
  component: AuditPage,
});

function AuditPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg title={t("audit.title")} subtitle={t("audit.subtitle")} perm={ORG_PERMS.auditView}>
      {(orgId) => <Audit orgId={orgId} />}
    </RequireOrg>
  );
}

function useFmtDate() {
  const { i18n } = useTranslation();
  return (value: string) =>
    new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
}

function Audit({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-5">
      <Alert className="notebook-surface ledger-margin">
        <ShieldCheck className="size-5 text-primary" aria-hidden />
        <AlertDescription>{t("audit.readOnly")}</AlertDescription>
      </Alert>
      <Tabs defaultValue="audit">
        <TabsList className="h-auto max-w-full flex-wrap justify-start gap-1 rounded-none border-b bg-transparent p-0">
          <TabsTrigger
            value="audit"
            className="min-h-11 rounded-t-lg border border-b-0 border-transparent px-4 py-2 data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:shadow-none"
          >
            {t("audit.auditTab")}
          </TabsTrigger>
          <TabsTrigger
            value="activity"
            className="min-h-11 rounded-t-lg border border-b-0 border-transparent px-4 py-2 data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:shadow-none"
          >
            {t("audit.activityTab")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="audit" className="pt-4">
          <AuditTab orgId={orgId} />
        </TabsContent>
        <TabsContent value="activity" className="pt-4">
          <ActivityTab orgId={orgId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Pager({
  page,
  total,
  onPage,
}: {
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t("audit.prevPage")}
      </Button>
      <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
        {t("audit.pageOf", { page, pages })}
      </span>
      <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t("audit.nextPage")}
      </Button>
    </div>
  );
}

function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative min-w-56 flex-1">
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-11 rounded-lg ps-9"
      />
    </div>
  );
}

function DetailsCell({ metadata }: { metadata: unknown }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const entries =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? Object.entries(metadata as Record<string, unknown>)
      : [];
  if (entries.length === 0)
    return <span className="text-sm text-muted-foreground">{t("audit.noDetails")}</span>;
  return (
    <div>
      <Button variant="ghost" size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? t("audit.hideDetails") : t("audit.showDetails")}
      </Button>
      {open ? (
        <dl className="mt-2 space-y-1.5 rounded-lg border bg-muted/50 p-3 text-xs">
          {entries.map(([key, value]) => (
            <div key={key} className="flex flex-wrap gap-2">
              <dt dir="ltr" className="font-mono font-semibold">
                {key}
              </dt>
              <dd className="break-all text-muted-foreground">
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function AuditTab({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const fmtDate = useFmtDate();
  const [query, setQuery] = useState("");
  const [entityType, setEntityType] = useState("all");
  const [page, setPage] = useState(1);
  const audit = useQuery(auditOptions(orgId, { page, entityType, query }));
  const total = audit.data?.total ?? 0;
  const searching = Boolean(query) || entityType !== "all";

  return (
    <div className="space-y-5">
      <div className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 p-3">
        <SearchBox
          value={query}
          placeholder={t("audit.searchAudit")}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
        <Select
          value={entityType}
          onValueChange={(v) => {
            setEntityType(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-56 rounded-lg" aria-label={t("audit.colEntity")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("audit.allEntities")}</SelectItem>
            {AUDIT_ENTITY_TYPES.map((entity) => (
              <SelectItem key={entity} value={entity}>
                {t(`audit.entity.${entity}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {audit.isLoading ? (
        <LoadingState />
      ) : audit.isError ? (
        <ErrorState title={t("audit.listError")} onRetry={() => void audit.refetch()} />
      ) : (audit.data?.rows.length ?? 0) === 0 ? (
        searching ? (
          <EmptyState title={t("audit.emptySearch")} hint={t("audit.emptySearchHint")} />
        ) : (
          <EmptyState title={t("audit.emptyAudit")} hint={t("audit.emptyAuditHint")} />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("audit.resultsCount", { count: total })}
          </p>
          <div className="notebook-surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("audit.colWhen")}</TableHead>
                  <TableHead>{t("audit.colAction")}</TableHead>
                  <TableHead>{t("audit.colEntity")}</TableHead>
                  <TableHead>{t("audit.colActor")}</TableHead>
                  <TableHead>{t("audit.colDetails")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(audit.data?.rows ?? []).map((row) => {
                  const { entity, op } = splitAuditAction(row.action);
                  const knownEntity = (AUDIT_ENTITY_TYPES as readonly string[]).includes(entity);
                  const knownOp = ["insert", "update", "delete"].includes(op);
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                        {fmtDate(row.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          className="gap-1.5 rounded-md"
                          variant={
                            op === "delete"
                              ? "destructive"
                              : op === "insert"
                                ? "default"
                                : "secondary"
                          }
                        >
                          <span
                            aria-hidden
                            className={
                              op === "delete"
                                ? "size-1.5 rounded-full bg-destructive-foreground/80"
                                : op === "insert"
                                  ? "size-1.5 rounded-full bg-primary-foreground/80"
                                  : "size-1.5 rounded-full bg-brass"
                            }
                          />
                          {knownOp ? t(`audit.op.${op}`) : op || row.action}
                        </Badge>
                        <span dir="ltr" className="ms-2 font-mono text-xs text-muted-foreground">
                          {row.action}
                        </span>
                      </TableCell>
                      <TableCell>
                        {knownEntity ? t(`audit.entity.${entity}`) : row.entity_type}
                        {row.entity_id ? (
                          <span dir="ltr" className="block font-mono text-xs text-muted-foreground">
                            {shortId(row.entity_id)}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {row.actor_user_id ? (
                          <span dir="ltr" className="font-mono text-xs">
                            {shortId(row.actor_user_id)}
                          </span>
                        ) : (
                          t("audit.systemActor")
                        )}
                      </TableCell>
                      <TableCell>
                        <DetailsCell metadata={row.metadata} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} total={total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function ActivityTab({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const fmtDate = useFmtDate();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const activity = useQuery(activityOptions(orgId, { page, query }));
  const total = activity.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 p-3">
        <SearchBox
          value={query}
          placeholder={t("audit.searchActivity")}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
      </div>

      {activity.isLoading ? (
        <LoadingState />
      ) : activity.isError ? (
        <ErrorState title={t("audit.listError")} onRetry={() => void activity.refetch()} />
      ) : (activity.data?.rows.length ?? 0) === 0 ? (
        query ? (
          <EmptyState title={t("audit.emptySearch")} hint={t("audit.emptySearchHint")} />
        ) : (
          <EmptyState title={t("audit.emptyActivity")} hint={t("audit.emptyActivityHint")} />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("audit.resultsCount", { count: total })}
          </p>
          <div className="notebook-surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("audit.colWhen")}</TableHead>
                  <TableHead>{t("audit.colActivity")}</TableHead>
                  <TableHead>{t("audit.colUser")}</TableHead>
                  <TableHead>{t("audit.colDetails")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(activity.data?.rows ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                      {fmtDate(row.created_at)}
                    </TableCell>
                    <TableCell>
                      <span dir="ltr" className="font-mono text-sm">
                        {row.activity}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span dir="ltr" className="font-mono text-xs">
                        {shortId(row.user_id)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <DetailsCell metadata={row.metadata} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={page} total={total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
