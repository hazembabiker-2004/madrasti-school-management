import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, CalendarClock, CreditCard, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { errorKey } from "@/lib/errors";
import { hasPermAll, ORG_PERMS } from "@/lib/org";
import {
  CURRENT_SUBSCRIPTION_STATUSES,
  daysUntil,
  effectiveLimit,
  INVOICE_STATUSES,
  latestUsage,
  limitState,
  SUBSCRIPTION_STATUSES,
  type LimitState,
} from "@/lib/phase5";
import { setOrganizationFeature, subscriptionOptions } from "@/lib/phase5-api";
import { useCtx, useOrgPerms } from "@/lib/session";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/org/subscription")({
  head: () => ({ meta: [{ title: "الاشتراك والحدود | مدرستي" }] }),
  component: SubscriptionPage,
});

function SubscriptionPage() {
  const { t } = useTranslation();
  return (
    <RequireOrg
      title={t("subscription.title")}
      subtitle={t("subscription.subtitle")}
      perm={ORG_PERMS.subscriptionsView}
    >
      {(orgId) => <Subscription orgId={orgId} />}
    </RequireOrg>
  );
}

function Subscription({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const ctx = useCtx();
  const perms = useOrgPerms(orgId);
  const queryClient = useQueryClient();
  const data = useQuery(subscriptionOptions(orgId));
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canManageFeatures = hasPermAll(perms.rows, ORG_PERMS.manage);
  const view = data.data;
  const planById = useMemo(() => new Map((view?.plans ?? []).map((p) => [p.id, p])), [view?.plans]);
  const current = view?.subscriptions.find((s) =>
    (CURRENT_SUBSCRIPTION_STATUSES as readonly string[]).includes(s.status),
  );
  const currentPlan = current ? planById.get(current.plan_id) : undefined;
  const usage = useMemo(() => latestUsage(view?.usage ?? []), [view?.usage]);
  const orgFeatureByKey = useMemo(
    () => new Map((view?.organizationFeatures ?? []).map((f) => [f.feature_key, f])),
    [view?.organizationFeatures],
  );
  const planFeatures = useMemo(() => {
    const raw = currentPlan?.features;
    return new Set(Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string") : []);
  }, [currentPlan]);

  const fmtDate = (value: string) =>
    new Intl.DateTimeFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB", {
      dateStyle: "medium",
    }).format(new Date(`${value}T00:00:00`));
  const fmtNumber = (value: number) =>
    new Intl.NumberFormat(i18n.language === "ar" ? "ar-SD-u-nu-latn" : "en-GB").format(value);

  const featureMutation = useMutation({
    mutationFn: (args: { key: string; enabled: boolean; exists: boolean }) =>
      setOrganizationFeature(orgId, ctx.data?.user_id ?? "", args.key, args.enabled, args.exists),
    onSuccess: async () => {
      setNotice(t("subscription.featureSaved"));
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ["org", orgId, "subscription"] });
    },
    onError: (error) => setActionError(t(errorKey(error))),
  });

  if (data.isLoading || perms.loading) return <LoadingState />;
  if (data.isError || !view)
    return <ErrorState title={t("subscription.listError")} onRetry={() => void data.refetch()} />;

  const branchesLimit = limitState(
    view.activeBranches,
    effectiveLimit(current?.max_branches_override, currentPlan?.max_branches),
  );
  const usersLimit = limitState(
    view.countedMembers,
    effectiveLimit(current?.max_users_override, currentPlan?.max_users),
  );
  const days = current ? daysUntil(current.period_end) : null;

  return (
    <div className="space-y-6">
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      <section className="overflow-hidden rounded-3xl border bg-gradient-to-l from-accent/90 via-card to-card p-5 shadow-[var(--shadow-card)] sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-[var(--shadow-pop)]">
            <CreditCard className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-muted-foreground">{t("subscription.currentPlan")}</p>
            {current && currentPlan ? (
              <>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h2 className="text-2xl font-bold tracking-tight">
                    {i18n.language === "ar" ? currentPlan.name_ar : currentPlan.name_en}
                  </h2>
                  <SubscriptionBadge status={current.status} />
                  {current.status === "past_due" ? (
                    <Badge variant="destructive" className="rounded-full">
                      {t("subscription.status.past_due")}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {t("subscription.price", {
                    price: fmtNumber(Number(currentPlan.price)),
                    currency: currentPlan.currency_code,
                    interval: t(`subscription.interval.${currentPlan.billing_interval}`),
                  })}
                  {" · "}
                  {t("subscription.period", {
                    start: fmtDate(current.period_start),
                    end: fmtDate(current.period_end),
                  })}
                  {days !== null ? (
                    <>
                      {" · "}
                      {days > 0
                        ? t("subscription.daysLeft", { count: days })
                        : days === 0
                          ? t("subscription.endsToday")
                          : t("subscription.endedDaysAgo", { count: -days })}
                    </>
                  ) : null}
                </p>
                {days !== null ? (
                  <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-card/80 px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-card)]">
                    <CalendarClock className="size-4 text-primary" aria-hidden />
                    {days > 0
                      ? t("subscription.daysLeft", { count: days })
                      : days === 0
                        ? t("subscription.endsToday")
                        : t("subscription.endedDaysAgo", { count: -days })}
                  </p>
                ) : null}
                {current.notes ? (
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{current.notes}</p>
                ) : null}
              </>
            ) : (
              <>
                <h2 className="mt-1 text-xl font-bold">{t("subscription.noSubscription")}</h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                  {t("subscription.noSubscriptionHint")}
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-bold">{t("subscription.limits")}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{t("subscription.limitsHint")}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <LimitCard
            label={t("subscription.branchesLimit")}
            state={branchesLimit}
            override={current?.max_branches_override != null}
            fmtNumber={fmtNumber}
          />
          <LimitCard
            label={t("subscription.usersLimit")}
            state={usersLimit}
            override={current?.max_users_override != null}
            fmtNumber={fmtNumber}
          />
          <section className="rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)]">
            <p className="text-sm text-muted-foreground">{t("subscription.studentsLimit")}</p>
            <p className="mt-2 text-3xl font-bold leading-none tabular-nums">
              {currentPlan?.max_students != null
                ? fmtNumber(currentPlan.max_students)
                : t("subscription.unlimited")}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {t("subscription.studentsHint")}
            </p>
          </section>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-bold">{t("subscription.usage")}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{t("subscription.usageHint")}</p>
        </div>
        {usage.length === 0 ? (
          <EmptyState
            title={t("subscription.emptyUsage")}
            hint={t("subscription.emptyUsageHint")}
          />
        ) : (
          <div className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--shadow-card)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("subscription.colMetric")}</TableHead>
                  <TableHead>{t("subscription.colValue")}</TableHead>
                  <TableHead>{t("subscription.colMeasured")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <span
                        dir="ltr"
                        className="inline-block rounded-lg bg-accent px-2 py-1 font-mono text-xs font-semibold text-accent-foreground"
                      >
                        {row.metric}
                      </span>
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {fmtNumber(Number(row.value))}
                    </TableCell>
                    <TableCell>{fmtDate(row.measured_on)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">{t("subscription.invoices")}</h2>
        {view.invoices.length === 0 ? (
          <EmptyState
            title={t("subscription.emptyInvoices")}
            hint={t("subscription.emptyInvoicesHint")}
          />
        ) : (
          <div className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--shadow-card)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("subscription.colAmount")}</TableHead>
                  <TableHead>{t("subscription.colInvoiceStatus")}</TableHead>
                  <TableHead>{t("subscription.colPeriod")}</TableHead>
                  <TableHead>{t("subscription.colDue")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.invoices.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="font-semibold tabular-nums">
                      {fmtNumber(Number(invoice.amount))} {invoice.currency_code}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          invoice.status === "paid"
                            ? "default"
                            : invoice.status === "open"
                              ? "secondary"
                              : "outline"
                        }
                        className="gap-1.5 rounded-full"
                      >
                        <span
                          aria-hidden
                          className={
                            invoice.status === "paid"
                              ? "size-1.5 rounded-full bg-emerald-300"
                              : invoice.status === "open"
                                ? "size-1.5 rounded-full bg-amber-400"
                                : "size-1.5 rounded-full bg-muted-foreground/60"
                          }
                        />
                        {(INVOICE_STATUSES as readonly string[]).includes(invoice.status)
                          ? t(`subscription.invoiceStatus.${invoice.status}`)
                          : invoice.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {t("subscription.period", {
                        start: fmtDate(invoice.period_start),
                        end: fmtDate(invoice.period_end),
                      })}
                    </TableCell>
                    <TableCell>{invoice.due_date ? fmtDate(invoice.due_date) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Sparkles className="size-5 text-primary" aria-hidden />
            {t("subscription.features")}
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {t("subscription.featuresHint")}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {view.platformFeatures.map((feature) => {
            const orgFeature = orgFeatureByKey.get(feature.key);
            const enabled = orgFeature?.enabled ?? feature.is_core;
            const inPlan = planFeatures.has(feature.key);
            return (
              <section
                key={feature.key}
                className="flex items-start justify-between gap-4 rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-pop)]"
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {i18n.language === "ar" ? feature.name_ar : feature.name_en}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {feature.is_core ? (
                      <Badge variant="secondary" className="rounded-full">
                        {t("subscription.featureCore")}
                      </Badge>
                    ) : null}
                    {!feature.is_available ? (
                      <Badge variant="outline" className="rounded-full">
                        {t("subscription.featureUnavailable")}
                      </Badge>
                    ) : null}
                    <Badge variant={inPlan ? "default" : "outline"} className="rounded-full">
                      {inPlan
                        ? t("subscription.featureInPlan")
                        : t("subscription.featureNotInPlan")}
                    </Badge>
                    <Badge
                      variant={enabled ? "default" : "secondary"}
                      className="gap-1.5 rounded-full"
                    >
                      <span
                        aria-hidden
                        className={
                          enabled
                            ? "size-1.5 rounded-full bg-emerald-300"
                            : "size-1.5 rounded-full bg-muted-foreground/60"
                        }
                      />
                      {enabled
                        ? t("subscription.featureEnabled")
                        : t("subscription.featureDisabled")}
                    </Badge>
                  </div>
                </div>
                <Switch
                  checked={enabled}
                  disabled={
                    !canManageFeatures ||
                    feature.is_core ||
                    !feature.is_available ||
                    featureMutation.isPending
                  }
                  aria-label={i18n.language === "ar" ? feature.name_ar : feature.name_en}
                  onCheckedChange={(next) =>
                    featureMutation.mutate({
                      key: feature.key,
                      enabled: next,
                      exists: orgFeature !== undefined,
                    })
                  }
                />
              </section>
            );
          })}
        </div>
      </section>

      {view.subscriptions.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">{t("subscription.history")}</h2>
          <div className="overflow-x-auto rounded-3xl border bg-card shadow-[var(--shadow-card)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("subscription.colPlan")}</TableHead>
                  <TableHead>{t("subscription.colStatus")}</TableHead>
                  <TableHead>{t("subscription.colPeriod")}</TableHead>
                  <TableHead>{t("subscription.colPeriodEnd")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.subscriptions.map((sub) => {
                  const plan = planById.get(sub.plan_id);
                  return (
                    <TableRow key={sub.id}>
                      <TableCell className="font-semibold">
                        {plan ? (i18n.language === "ar" ? plan.name_ar : plan.name_en) : "—"}
                      </TableCell>
                      <TableCell>
                        <SubscriptionBadge status={sub.status} />
                      </TableCell>
                      <TableCell>
                        {t("subscription.period", {
                          start: fmtDate(sub.period_start),
                          end: fmtDate(sub.period_end),
                        })}
                      </TableCell>
                      <TableCell>{fmtDate(sub.period_end)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function SubscriptionBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const known = (SUBSCRIPTION_STATUSES as readonly string[]).includes(status);
  return (
    <Badge
      variant={
        status === "active"
          ? "default"
          : status === "past_due"
            ? "destructive"
            : status === "trialing"
              ? "secondary"
              : "outline"
      }
      className="gap-1.5 rounded-full"
    >
      <span
        aria-hidden
        className={
          status === "active"
            ? "size-1.5 rounded-full bg-emerald-300"
            : status === "past_due"
              ? "size-1.5 rounded-full bg-red-200"
              : status === "trialing"
                ? "size-1.5 rounded-full bg-amber-400"
                : "size-1.5 rounded-full bg-muted-foreground/60"
        }
      />
      {known ? t(`subscription.status.${status}`) : status}
    </Badge>
  );
}

function LimitCard({
  label,
  state,
  override,
  fmtNumber,
}: {
  label: string;
  state: LimitState;
  override: boolean;
  fmtNumber: (value: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-pop)]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{label}</p>
        {state.reached ? (
          <Badge variant="destructive" className="rounded-full">
            <AlertTriangle className="size-3" aria-hidden />
            {t("subscription.limitReached")}
          </Badge>
        ) : state.near ? (
          <Badge variant="secondary" className="rounded-full">
            {t("subscription.limitNear")}
          </Badge>
        ) : null}
      </div>
      <p className="mt-2 text-3xl font-bold leading-none tabular-nums">
        {state.limit === null
          ? `${fmtNumber(state.used)} · ${t("subscription.unlimited")}`
          : t("subscription.usedOf", {
              used: fmtNumber(state.used),
              limit: fmtNumber(state.limit),
            })}
      </p>
      {state.percent !== null ? (
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={state.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={label}
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
              state.reached ? "bg-destructive" : state.near ? "bg-warning" : "bg-primary",
            )}
            style={{ width: `${state.percent}%` }}
          />
        </div>
      ) : null}
      {override ? (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {t("subscription.overrideHint")}
        </p>
      ) : null}
    </section>
  );
}
