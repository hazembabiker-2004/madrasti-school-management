import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Ticket } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { errorKey } from "@/lib/errors";
import { type Branch } from "@/lib/org-api";
import { registrationCodeStatus } from "@/lib/phase5";
import {
  createRegistrationCode,
  issuedOptions,
  registrationCodesOptions,
  type IdentifierScheme,
} from "@/lib/phase5-api";
import { PAGE_SIZE, useCtx } from "@/lib/session";
import { PersonSelect } from "@/components/org/registration/person-select";

export function IssuedTab({
  orgId,
  schemes,
  branches,
  persons,
  fmtDate,
}: {
  orgId: string;
  schemes: IdentifierScheme[];
  branches: Branch[];
  persons: { id: string; full_name: string }[];
  fmtDate: (value: string) => string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [schemeId, setSchemeId] = useState("all");
  const [kind, setKind] = useState("all");
  const [page, setPage] = useState(1);
  const issued = useQuery(issuedOptions(orgId, { page, query, schemeId, manual: kind }));
  const schemeById = useMemo(() => new Map(schemes.map((s) => [s.id, s])), [schemes]);
  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const personById = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  const total = issued.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const searching = Boolean(query) || schemeId !== "all" || kind !== "all";

  return (
    <div className="space-y-5">
      <div className="notebook-surface ledger-margin flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder={t("registration.searchIssued")}
            aria-label={t("registration.searchIssued")}
            className="h-11 rounded-lg ps-9"
          />
        </div>
        <Select
          value={schemeId}
          onValueChange={(v) => {
            setSchemeId(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-52 rounded-lg" aria-label={t("registration.colScheme")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("registration.allSchemes")}</SelectItem>
            {schemes.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={kind}
          onValueChange={(v) => {
            setKind(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="h-11 w-44 rounded-lg" aria-label={t("registration.colKind")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("registration.allKinds")}</SelectItem>
            <SelectItem value="generated">{t("registration.kindGenerated")}</SelectItem>
            <SelectItem value="manual">{t("registration.kindManual")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {issued.isLoading ? (
        <LoadingState />
      ) : issued.isError ? (
        <ErrorState title={t("registration.listError")} onRetry={() => void issued.refetch()} />
      ) : (issued.data?.rows.length ?? 0) === 0 ? (
        searching ? (
          <EmptyState
            title={t("registration.emptySearch")}
            hint={t("registration.emptySearchHint")}
          />
        ) : (
          <EmptyState
            title={t("registration.emptyIssued")}
            hint={t("registration.emptyIssuedHint")}
          />
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("registration.resultsCount", { count: total })}
          </p>
          <div className="notebook-surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("registration.colIdentifier")}</TableHead>
                  <TableHead>{t("registration.colScheme")}</TableHead>
                  <TableHead>{t("registration.colKind")}</TableHead>
                  <TableHead>{t("registration.colBranch")}</TableHead>
                  <TableHead>{t("registration.colPerson")}</TableHead>
                  <TableHead>{t("registration.colIssuedAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(issued.data?.rows ?? []).map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <span
                        dir="ltr"
                        className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-sm font-semibold"
                      >
                        {row.identifier}
                      </span>
                    </TableCell>
                    <TableCell>{schemeById.get(row.scheme_id)?.name ?? "—"}</TableCell>
                    <TableCell>
                      <Badge
                        variant={row.is_manual ? "outline" : "secondary"}
                        className="rounded-md"
                      >
                        {row.is_manual
                          ? t("registration.kindManual")
                          : t("registration.kindGenerated")}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {row.branch_id ? (branchById.get(row.branch_id)?.name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>
                      {row.person_id ? (personById.get(row.person_id)?.full_name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>{fmtDate(row.issued_at)}</TableCell>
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
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t("registration.prevPage")}
              </Button>
              <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
                {t("registration.pageOf", { page, pages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t("registration.nextPage")}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export function CodesTab({
  orgId,
  canCreateCode,
  persons,
  fmtDate,
}: {
  orgId: string;
  canCreateCode: boolean;
  persons: { id: string; full_name: string }[];
  fmtDate: (value: string) => string;
}) {
  const { t } = useTranslation();
  const ctx = useCtx();
  const queryClient = useQueryClient();
  const codes = useQuery(registrationCodesOptions(orgId));
  const [creating, setCreating] = useState(false);
  const [purpose, setPurpose] = useState("enrollment");
  const [days, setDays] = useState(7);
  const [personId, setPersonId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const personById = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);

  const createMutation = useMutation({
    mutationFn: () =>
      createRegistrationCode(orgId, ctx.data?.user_id ?? "", {
        purpose,
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
        ...(personId ? { personId } : {}),
      }),
    onSuccess: async () => {
      setCreating(false);
      setNotice(t("registration.codeCreated"));
      await queryClient.invalidateQueries({ queryKey: ["org", orgId, "registration-codes"] });
    },
    onError: (error) => setFormError(t(errorKey(error))),
  });

  return (
    <div className="space-y-5">
      <p className="notebook-surface ledger-margin p-4 text-sm leading-6 text-muted-foreground">
        {t("registration.codesHint")}
      </p>
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {canCreateCode ? (
        <div className="flex">
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Ticket className="size-4" aria-hidden />
            {t("registration.newCode")}
          </Button>
        </div>
      ) : null}
      {codes.isLoading ? (
        <LoadingState />
      ) : codes.isError ? (
        <ErrorState title={t("registration.listError")} onRetry={() => void codes.refetch()} />
      ) : (codes.data?.length ?? 0) === 0 ? (
        <EmptyState
          title={t("registration.emptyCodes")}
          hint={t("registration.emptyCodesHint")}
          action={
            canCreateCode ? (
              <Button onClick={() => setCreating(true)}>{t("registration.newCode")}</Button>
            ) : undefined
          }
        />
      ) : (
        <div className="notebook-surface overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("registration.colCode")}</TableHead>
                <TableHead>{t("registration.colPurpose")}</TableHead>
                <TableHead>{t("registration.colPerson")}</TableHead>
                <TableHead>{t("registration.colCodeState")}</TableHead>
                <TableHead>{t("registration.colExpires")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(codes.data ?? []).map((code) => {
                const status = registrationCodeStatus(code);
                return (
                  <TableRow key={code.id}>
                    <TableCell>
                      <span
                        dir="ltr"
                        className="inline-block rounded-md border bg-background px-2 py-1 font-mono text-sm font-semibold"
                      >
                        {code.code}
                      </span>
                    </TableCell>
                    <TableCell>{code.purpose}</TableCell>
                    <TableCell>
                      {code.person_id ? (personById.get(code.person_id)?.full_name ?? "—") : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        className="gap-1.5 rounded-md"
                        variant={
                          status === "open"
                            ? "default"
                            : status === "used"
                              ? "secondary"
                              : "outline"
                        }
                      >
                        <span
                          aria-hidden
                          className={
                            status === "open"
                              ? "size-1.5 rounded-full bg-primary-foreground/80"
                              : status === "used"
                                ? "size-1.5 rounded-full bg-brass"
                                : "size-1.5 rounded-full bg-muted-foreground/60"
                          }
                        />
                        {t(`registration.codeState.${status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>{fmtDate(code.expires_at)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={creating}
        onOpenChange={(next) => {
          if (!next) setCreating(false);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("registration.newCode")}</DialogTitle>
            <DialogDescription>{t("registration.codesHint")}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!Number.isInteger(days) || days < 1 || days > 365) {
                setFormError(t("errors.invalid"));
                return;
              }
              setFormError(null);
              createMutation.mutate();
            }}
          >
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="code-purpose">{t("registration.codePurpose")}</Label>
              <Input
                id="code-purpose"
                value={purpose}
                dir="ltr"
                maxLength={60}
                placeholder={t("registration.codePurposePlaceholder")}
                onChange={(e) => setPurpose(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="code-days">{t("registration.codeExpiryDays")}</Label>
              <Input
                id="code-days"
                type="number"
                dir="ltr"
                min={1}
                max={365}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </div>
            <PersonSelect persons={persons} value={personId} onChange={setPersonId} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreating(false)}
                disabled={createMutation.isPending}
              >
                {t("registration.cancel")}
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? t("registration.creating") : t("registration.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
