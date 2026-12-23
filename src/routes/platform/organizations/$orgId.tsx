import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Building2, CreditCard, TriangleAlert, UserRound, Users } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { RequirePlatform } from "@/components/app/RequirePlatform";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import {
  MemberStatusBadge,
  OrgStatusBadge,
  StatCard,
  SubscriptionStatusBadge,
  FieldError,
} from "@/components/platform/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorKey } from "@/lib/errors";
import { fmtDate, orgName, pickName, usePrefs } from "@/lib/prefs";
import {
  ASSIGNABLE_SUBSCRIPTION_STATUSES,
  hasPlatformPerm,
  isUuid,
  MAX_ASSIGN_PERIOD_YEARS,
  MAX_OVERRIDE_LIMIT,
  PLATFORM_PERMS,
  validateAssignSubscription,
  type AssignSubscriptionErrors,
  type AssignSubscriptionInput,
  type OrgStatus,
} from "@/lib/platform";
import {
  assignSubscription,
  organizationOptions,
  plansOptions,
  setOrganizationStatus,
} from "@/lib/platform-api";
import { useCtx } from "@/lib/session";

export const Route = createFileRoute("/platform/organizations/$orgId")({
  head: () => ({ meta: [{ title: "تفاصيل المؤسسة | مدرستي" }] }),
  component: OrganizationDetailPage,
});

function OrganizationDetailPage() {
  const { t } = useTranslation();
  const { orgId } = Route.useParams();
  return (
    <RequirePlatform title={t("platform.organizationsTitle")}>
      <OrganizationDetail orgId={orgId} />
    </RequirePlatform>
  );
}

function Card({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: typeof Users;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border bg-card p-6 shadow-[var(--shadow-card)]">
      <h2 className="mb-4 flex items-center gap-2 font-bold">
        <span className="grid size-9 place-items-center rounded-xl bg-accent text-accent-foreground">
          <Icon className="size-4" aria-hidden />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function defaultPeriodEnd(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

function maxPeriodEnd(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + MAX_ASSIGN_PERIOD_YEARS);
  return d.toISOString().slice(0, 10);
}

function OrganizationDetail({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  const ctx = useCtx();
  const queryClient = useQueryClient();
  const validOrgId = isUuid(orgId);
  const detail = useQuery({ ...organizationOptions(orgId), enabled: validOrgId });
  const plans = useQuery({ ...plansOptions, enabled: validOrgId });
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<OrgStatus | null>(null);
  const [confirmAssign, setConfirmAssign] = useState(false);
  const [assignInput, setAssignInput] = useState<AssignSubscriptionInput>({
    planId: "",
    status: "active",
    periodEnd: defaultPeriodEnd(),
    maxBranches: "",
    maxUsers: "",
  });
  const [assignErrors, setAssignErrors] = useState<AssignSubscriptionErrors>({});

  const canManage = hasPlatformPerm(ctx.data?.platform_permissions, PLATFORM_PERMS.manage);
  const canSubscriptions = hasPlatformPerm(
    ctx.data?.platform_permissions,
    PLATFORM_PERMS.subscriptions,
  );

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["platform"] });

  const statusMutation = useMutation({
    mutationFn: (status: OrgStatus) => setOrganizationStatus(orgId, status),
    onSuccess: async () => {
      setPendingStatus(null);
      setFormError(null);
      setNotice(t("platform.statusDone"));
      await invalidate();
    },
    onError: (error) => {
      setPendingStatus(null);
      setFormError(t(errorKey(error)));
    },
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      assignSubscription({
        orgId,
        planId: assignInput.planId,
        status: assignInput.status,
        periodEnd: assignInput.periodEnd,
        maxBranches: assignInput.maxBranches.trim() ? Number(assignInput.maxBranches) : null,
        maxUsers: assignInput.maxUsers.trim() ? Number(assignInput.maxUsers) : null,
      }),
    onSuccess: async () => {
      setConfirmAssign(false);
      setFormError(null);
      setNotice(t("platform.assignDone"));
      await invalidate();
    },
    onError: (error) => {
      setConfirmAssign(false);
      setFormError(t(errorKey(error)));
    },
  });

  function onAssignSubmit(event: FormEvent) {
    event.preventDefault();
    const errors = validateAssignSubscription(assignInput);
    setAssignErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length === 0) setConfirmAssign(true);
  }

  const backButton = (
    <Button asChild variant="outline">
      <Link to="/platform/organizations">{t("platform.backToOrganizations")}</Link>
    </Button>
  );
  if (!validOrgId) return <EmptyState title={t("platform.notFound")} action={backButton} />;
  if (detail.isLoading) return <LoadingState />;
  if (detail.isError || !detail.data)
    return <ErrorState title={t("platform.detailError")} onRetry={() => void detail.refetch()} />;
  const { organization: org, summary, subscriptions } = detail.data;
  if (!org) return <EmptyState title={t("platform.notFound")} action={backButton} />;

  const current = subscriptions.find((s) =>
    (ASSIGNABLE_SUBSCRIPTION_STATUSES as readonly string[]).includes(s.status),
  );
  const assignFieldError = (key: keyof AssignSubscriptionInput) =>
    assignErrors[key] ? t(`platform.validation.${assignErrors[key]}`) : undefined;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ms-2">
        <Link to="/platform/organizations">
          <ArrowRight className="size-4 ltr:rotate-180" aria-hidden />
          {t("platform.backToOrganizations")}
        </Link>
      </Button>

      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-bold">{orgName(org, lang)}</h2>
        <OrgStatusBadge status={org.status} />
        <span className="text-sm text-muted-foreground" dir="ltr">
          {org.slug}
        </span>
      </div>

      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {formError ? (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Users} label={t("platform.membersActive")} value={summary.members_active} />
        <StatCard
          icon={Users}
          label={t("platform.membersInvited")}
          value={summary.members_invited}
        />
        <StatCard
          icon={Users}
          label={t("platform.membersSuspended")}
          value={summary.members_suspended}
          tone={summary.members_suspended > 0 ? "warning" : undefined}
        />
        <StatCard
          icon={Building2}
          label={t("platform.branches")}
          value={summary.branches_active}
          hint={t("platform.branchesOf", { total: summary.branches_total })}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={t("platform.info")} icon={Building2}>
          <dl className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">{t("platform.contactEmail")}</dt>
              <dd dir="ltr" className="font-medium">
                {org.contact_email ?? "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">{t("platform.countryCurrency")}</dt>
              <dd dir="ltr" className="font-medium">
                {org.country_code} / {org.currency_code}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">{t("platform.timezone")}</dt>
              <dd dir="ltr" className="font-medium">
                {org.timezone}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">{t("platform.createdAt")}</dt>
              <dd className="font-medium">{fmtDate(org.created_at, lang)}</dd>
            </div>
          </dl>
          <h3 className="mb-2 mt-6 font-semibold">{t("platform.owners")}</h3>
          {summary.owners.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("platform.noOwners")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {summary.owners.map((owner, i) => (
                <li
                  key={`${owner.email ?? owner.name}-${i}`}
                  className="flex flex-wrap items-center gap-2"
                >
                  <UserRound className="size-4 text-muted-foreground" aria-hidden />
                  <span className="font-medium">{owner.name}</span>
                  {owner.email ? (
                    <span className="text-muted-foreground" dir="ltr">
                      {owner.email}
                    </span>
                  ) : null}
                  <MemberStatusBadge status={owner.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t("platform.currentSubscription")} icon={CreditCard}>
          {current ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold">
                  {current.plan ? pickName(current.plan, lang) : "—"}
                </span>
                <SubscriptionStatusBadge status={current.status} />
              </div>
              <p className="text-muted-foreground">
                {t("platform.period")}: {fmtDate(current.period_start, lang)} —{" "}
                {fmtDate(current.period_end, lang)}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("platform.noPlan")}</p>
          )}
          {subscriptions.length > 0 ? (
            <>
              <h3 className="mb-2 mt-6 font-semibold">{t("platform.subscriptionHistory")}</h3>
              <ul className="divide-y text-sm">
                {subscriptions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{s.plan ? pickName(s.plan, lang) : "—"}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        {fmtDate(s.period_start, lang)} — {fmtDate(s.period_end, lang)}
                      </span>
                      <SubscriptionStatusBadge status={s.status} />
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>
      </div>

      {canSubscriptions ? (
        <Card title={t("platform.assignTitle")} icon={CreditCard}>
          <p className="mb-5 text-sm leading-6 text-muted-foreground">{t("platform.assignHint")}</p>
          <form onSubmit={onAssignSubmit} noValidate className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="assign-plan">{t("platform.plan")}</Label>
              {plans.isLoading ? (
                <Alert>
                  <AlertDescription>{t("platform.plansLoading")}</AlertDescription>
                </Alert>
              ) : plans.isError ? (
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-wrap items-center gap-3">
                    {t("platform.plansError")}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={plans.isFetching}
                      onClick={() => void plans.refetch()}
                    >
                      {t("common.retry")}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (plans.data ?? []).length === 0 ? (
                <Alert>
                  <AlertDescription>{t("platform.noPlans")}</AlertDescription>
                </Alert>
              ) : (
                <Select
                  value={assignInput.planId}
                  onValueChange={(v) => setAssignInput((p) => ({ ...p, planId: v }))}
                >
                  <SelectTrigger id="assign-plan" aria-invalid={Boolean(assignErrors.planId)}>
                    <SelectValue placeholder={t("platform.planPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(plans.data ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {pickName(p, lang)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <FieldError message={assignFieldError("planId")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="assign-status">{t("platform.assignStatus")}</Label>
              <Select
                value={assignInput.status}
                onValueChange={(v) => setAssignInput((p) => ({ ...p, status: v }))}
              >
                <SelectTrigger id="assign-status" aria-invalid={Boolean(assignErrors.status)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ASSIGNABLE_SUBSCRIPTION_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`platform.subscriptionStatus.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError message={assignFieldError("status")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="assign-end">{t("platform.periodEnd")}</Label>
              <Input
                id="assign-end"
                type="date"
                max={maxPeriodEnd()}
                value={assignInput.periodEnd}
                onChange={(e) => setAssignInput((p) => ({ ...p, periodEnd: e.target.value }))}
                aria-invalid={Boolean(assignErrors.periodEnd)}
              />
              <FieldError message={assignFieldError("periodEnd")} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="assign-branches">{t("platform.maxBranches")}</Label>
                <Input
                  id="assign-branches"
                  type="number"
                  min={1}
                  max={MAX_OVERRIDE_LIMIT}
                  value={assignInput.maxBranches}
                  onChange={(e) => setAssignInput((p) => ({ ...p, maxBranches: e.target.value }))}
                  aria-invalid={Boolean(assignErrors.maxBranches)}
                />
                <FieldError message={assignFieldError("maxBranches")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="assign-users">{t("platform.maxUsers")}</Label>
                <Input
                  id="assign-users"
                  type="number"
                  min={1}
                  max={MAX_OVERRIDE_LIMIT}
                  value={assignInput.maxUsers}
                  onChange={(e) => setAssignInput((p) => ({ ...p, maxUsers: e.target.value }))}
                  aria-invalid={Boolean(assignErrors.maxUsers)}
                />
                <FieldError message={assignFieldError("maxUsers")} />
              </div>
            </div>
            <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">
              {t("platform.overrideHint")}
            </p>
            <div className="sm:col-span-2">
              <Button
                type="submit"
                disabled={
                  assignMutation.isPending ||
                  plans.isLoading ||
                  plans.isError ||
                  (plans.data ?? []).length === 0
                }
              >
                {assignMutation.isPending ? t("platform.assigning") : t("platform.assign")}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {canManage ? (
        <Card title={t("platform.statusTitle")} icon={TriangleAlert}>
          <p className="mb-5 text-sm leading-6 text-muted-foreground">{t("platform.statusHint")}</p>
          <div className="flex flex-wrap gap-3">
            {org.status !== "active" ? (
              <Button
                disabled={statusMutation.isPending}
                onClick={() => setPendingStatus("active")}
              >
                {t("platform.activate")}
              </Button>
            ) : null}
            {org.status === "active" ? (
              <Button
                variant="outline"
                disabled={statusMutation.isPending}
                onClick={() => setPendingStatus("suspended")}
              >
                {t("platform.suspend")}
              </Button>
            ) : null}
            {org.status !== "archived" ? (
              <Button
                variant="destructive"
                disabled={statusMutation.isPending}
                onClick={() => setPendingStatus("archived")}
              >
                {t("platform.archive")}
              </Button>
            ) : null}
          </div>
        </Card>
      ) : null}

      <AlertDialog
        open={pendingStatus !== null}
        onOpenChange={(open) => {
          if (!open && !statusMutation.isPending) setPendingStatus(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("platform.statusConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingStatus ? t(`platform.statusConfirmBody.${pendingStatus}`) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusMutation.isPending}>
              {t("platform.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={statusMutation.isPending}
              className={
                pendingStatus === "suspended" || pendingStatus === "archived"
                  ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  : undefined
              }
              onClick={(event) => {
                // Keep the dialog open while the mutation runs; success and
                // error handlers close it explicitly.
                event.preventDefault();
                if (pendingStatus) statusMutation.mutate(pendingStatus);
              }}
            >
              {pendingStatus === "active"
                ? t("platform.activate")
                : pendingStatus === "suspended"
                  ? t("platform.suspend")
                  : pendingStatus === "archived"
                    ? t("platform.archive")
                    : t("platform.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmAssign}
        onOpenChange={(open) => {
          if (!assignMutation.isPending) setConfirmAssign(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("platform.assignConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("platform.assignConfirmBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={assignMutation.isPending}>
              {t("platform.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={assignMutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                assignMutation.mutate();
              }}
            >
              {assignMutation.isPending ? t("platform.assigning") : t("platform.assign")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
