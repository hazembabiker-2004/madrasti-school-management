import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  TriangleAlert,
  BadgePercent,
  FileText,
  HandCoins,
  Printer,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CategoryBars,
  DonutChart,
  KpiCard,
  SemanticProgress,
  type ChartTone,
} from "@/components/app/charts";
import { PrintFooter, PrintHeader } from "@/components/app/print";
import { EmptyState, ErrorState, LoadingState } from "@/components/app/states";
import { RequireOrg } from "@/components/org/RequireOrg";
import { SelectField } from "@/components/school/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  collectionRate,
  invoiceDisplayStatus,
  studentBalances,
  type InvoiceInstallment,
  type StudentInvoice,
  type StudentPayment,
} from "@/lib/finance";
import {
  discountsOptions,
  feeItemsOptions,
  financeSummaryOptions,
  installmentsOptions,
  invoicesOptions,
  paymentsOptions,
} from "@/lib/finance-api";
import { hasPerm, ORG_PERMS } from "@/lib/org";
import { branchesOptions } from "@/lib/org-api";
import {
  gradesOptions,
  schoolPersonsOptions,
  studentsOptions,
  termsOptions,
  yearsOptions,
} from "@/lib/school-api";
import { orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { useCtx, useOrgPerms } from "@/lib/session";
import { ArrearsTab } from "@/components/org/fees/arrears";
import { DiscountsTab } from "@/components/org/fees/discounts";
import { type Ctx, money, percent } from "@/components/org/fees/helpers";
import { InvoicesTab } from "@/components/org/fees/invoices";
import { ItemsTab } from "@/components/org/fees/items";
import { PaymentsTab } from "@/components/org/fees/payments";

export const Route = createFileRoute("/org/fees")({
  head: () => ({ meta: [{ title: "الرسوم والمالية | مدرستي" }] }),
  component: FeesPage,
});

function FeesPage() {
  const { t } = useTranslation();
  const { lang } = usePrefs();
  return (
    <RequireOrg
      title={t("finance.title")}
      subtitle={t("finance.subtitle")}
      perm={ORG_PERMS.financeView}
    >
      {(orgId, membership) => <Fees orgId={orgId} orgName={localizedOrgName(membership, lang)} />}
    </RequireOrg>
  );
}

function Fees({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const perms = useOrgPerms(orgId);
  const account = useCtx();
  const [tab, setTab] = useState("dashboard");
  const [yearId, setYearId] = useState("");
  const years = useQuery(yearsOptions(orgId));
  const effectiveYear =
    yearId || years.data?.find((y) => y.is_current)?.id || years.data?.[0]?.id || "";
  // No year yet (years still loading, or none exist): firing with
  // year='' paid two doomed requests on every cold open, then the
  // real pair again once years landed.
  const summary = useQuery({
    ...financeSummaryOptions(orgId, effectiveYear),
    enabled: Boolean(effectiveYear),
  });
  const invoices = useQuery({
    ...invoicesOptions(orgId, effectiveYear),
    enabled: Boolean(effectiveYear),
  });
  const installments = useQuery(installmentsOptions(orgId));
  const payments = useQuery(paymentsOptions(orgId));
  const feeItems = useQuery(feeItemsOptions(orgId));
  const discounts = useQuery(discountsOptions(orgId));
  const students = useQuery(studentsOptions(orgId));
  const persons = useQuery(schoolPersonsOptions(orgId));
  const branches = useQuery(branchesOptions(orgId));
  const terms = useQuery(termsOptions(orgId));
  const gradeLevels = useQuery(gradesOptions(orgId));

  const ctx: Ctx = useMemo(() => {
    const personName = new Map((persons.data ?? []).map((p) => [p.id, p.full_name]));
    return {
      orgId,
      userId: account.data?.user_id ?? "",
      orgName,
      yearName: (years.data ?? []).find((y) => y.id === effectiveYear)?.name ?? "",
      issuedBy: account.data?.account?.display_name ?? account.data?.account?.email ?? undefined,
      currency: summary.data?.currency_code ?? invoices.data?.[0]?.currency_code ?? "SDG",
      locale: i18n.language === "ar" ? "ar" : "en",
      today: new Date().toISOString().slice(0, 10),
      studentName: new Map(
        (students.data ?? []).map((s) => [s.id, personName.get(s.person_id) ?? s.id.slice(0, 8)]),
      ),
      branchName: new Map((branches.data ?? []).map((b) => [b.id, b.name])),
      canManage: hasPerm(perms.rows, ORG_PERMS.financeManage),
      canInvoice: hasPerm(perms.rows, ORG_PERMS.financeInvoice),
      canCollect: hasPerm(perms.rows, ORG_PERMS.financeCollect),
      canCorrect: hasPerm(perms.rows, ORG_PERMS.financeCorrect),
      invalidate: () => {
        void queryClient.invalidateQueries({ queryKey: ["org", orgId, "finance"] });
      },
    };
  }, [
    orgId,
    orgName,
    years.data,
    effectiveYear,
    account.data,
    summary.data,
    invoices.data,
    persons.data,
    students.data,
    branches.data,
    perms.rows,
    i18n.language,
    queryClient,
  ]);

  const dependencies = [
    years,
    // Disabled year queries (no academic year exists) are settled,
    // not pending forever: the page shows its honest empty state.
    ...(effectiveYear ? [summary, invoices] : []),
    installments,
    payments,
    feeItems,
    discounts,
    students,
    persons,
    branches,
    terms,
    gradeLevels,
  ];
  if (dependencies.some((q) => q.isPending)) return <LoadingState />;
  // A failed dependency must never render as "no payments / no
  // discounts / zero overdue": the whole screen waits for all of it,
  // and retry refetches exactly the queries that failed.
  if (dependencies.some((q) => q.isError))
    return (
      <ErrorState
        title={t("finance.title")}
        onRetry={() => {
          for (const q of dependencies) if (q.isError) void q.refetch();
        }}
      />
    );

  const yearInvoices = invoices.data ?? [];
  const yearPayments = (payments.data ?? []).filter((p) =>
    yearInvoices.some((i) => i.id === p.invoice_id),
  );

  const arrearsCount = studentBalances(yearInvoices, installments.data ?? [], ctx.today).filter(
    (row) => row.balance > 0,
  ).length;
  const tabHasPaper =
    tab === "dashboard"
      ? Boolean(effectiveYear)
      : tab === "invoices"
        ? yearInvoices.length > 0
        : tab === "payments"
          ? yearPayments.length > 0
          : tab === "items"
            ? (feeItems.data ?? []).length > 0
            : tab === "discounts"
              ? (discounts.data ?? []).length > 0
              : arrearsCount > 0;

  return (
    <div className="print-landscape">
      <PrintHeader
        title={`${t("finance.title")} · ${t(`finance.tabs.${tab}`)}`}
        organization={orgName}
        branch={t("finance.allBranches")}
        scope={ctx.yearName}
        issuedBy={ctx.issuedBy}
      />
      <Tabs value={tab} onValueChange={setTab} className="space-y-5">
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <TabsList className="flex-wrap">
            <TabsTrigger value="dashboard">{t("finance.tabs.dashboard")}</TabsTrigger>
            <TabsTrigger value="invoices">{t("finance.tabs.invoices")}</TabsTrigger>
            <TabsTrigger value="payments">{t("finance.tabs.payments")}</TabsTrigger>
            <TabsTrigger value="items">{t("finance.tabs.items")}</TabsTrigger>
            <TabsTrigger value="discounts">{t("finance.tabs.discounts")}</TabsTrigger>
            <TabsTrigger value="arrears">{t("finance.tabs.arrears")}</TabsTrigger>
          </TabsList>
          <div className="min-w-52">
            <SelectField
              id="fin-year"
              label={t("finance.year")}
              value={effectiveYear}
              onChange={setYearId}
              options={(years.data ?? []).map((y) => ({ value: y.id, label: y.name }))}
            />
          </div>
          <Button
            variant="outline"
            className="ms-auto"
            disabled={!tabHasPaper}
            onClick={() => window.print()}
          >
            <Printer className="me-2 size-4" />
            {t("finance.print")}
          </Button>
        </div>

        <TabsContent value="dashboard">
          <Dashboard
            ctx={ctx}
            invoices={yearInvoices}
            installments={installments.data ?? []}
            payments={yearPayments}
            summary={summary.data}
          />
        </TabsContent>
        <TabsContent value="invoices">
          <InvoicesTab
            ctx={ctx}
            yearId={effectiveYear}
            invoices={yearInvoices}
            installments={installments.data ?? []}
            payments={payments.data ?? []}
            feeItems={feeItems.data ?? []}
            discounts={discounts.data ?? []}
            students={(students.data ?? []).filter((s) => s.status !== "archived")}
            terms={(terms.data ?? []).filter((term) => term.academic_year_id === effectiveYear)}
          />
        </TabsContent>
        <TabsContent value="payments">
          <PaymentsTab ctx={ctx} payments={yearPayments} invoices={yearInvoices} />
        </TabsContent>
        <TabsContent value="items">
          <ItemsTab
            ctx={ctx}
            items={feeItems.data ?? []}
            branches={branches.data ?? []}
            gradeLevels={gradeLevels.data ?? []}
            years={years.data ?? []}
          />
        </TabsContent>
        <TabsContent value="discounts">
          <DiscountsTab
            ctx={ctx}
            discounts={discounts.data ?? []}
            students={(students.data ?? []).filter((s) => s.status !== "archived")}
            years={years.data ?? []}
          />
        </TabsContent>
        <TabsContent value="arrears">
          <ArrearsTab
            ctx={ctx}
            invoices={yearInvoices}
            installments={installments.data ?? []}
            payments={payments.data ?? []}
          />
        </TabsContent>
      </Tabs>
      <PrintFooter issuedBy={ctx.issuedBy} />
    </div>
  );
}

function Dashboard({
  ctx,
  invoices,
  installments,
  payments,
  summary,
}: {
  ctx: Ctx;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
  summary: (ReturnType<typeof useQuery>["data"] & object) | undefined;
}) {
  const { t } = useTranslation();
  const s = summary as
    | {
        invoiced_total: number;
        collected_total: number;
        outstanding_total: number;
        overdue_total: number;
        discount_total: number;
        invoice_count: number;
        paid_count: number;
        overdue_students: number;
      }
    | undefined;
  // A summary without its numeric fields is no summary: never render
  // NaN/undefined money figures while data is incomplete.
  if (
    !s ||
    s.invoice_count === 0 ||
    ![
      s.invoiced_total,
      s.collected_total,
      s.outstanding_total,
      s.overdue_total,
      s.discount_total,
      s.invoice_count,
      s.paid_count,
      s.overdue_students,
    ].every((value) => Number.isFinite(value))
  )
    return <EmptyState title={t("finance.noData")} />;
  const rate = collectionRate(s);
  // Real monthly collection series (completed payments only). Months with
  // no collection between the first and last payment month are real zeros,
  // so the sparkline never skips a gap and the delta always compares two
  // consecutive calendar months. The delta appears only when the latest
  // bucket is the current month and a previous calendar month exists in
  // the series — no previous period, no delta, never an invented baseline.
  const byMonth = new Map<string, number>();
  for (const payment of payments) {
    if (payment.status !== "completed") continue;
    const month = payment.received_on.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    byMonth.set(month, (byMonth.get(month) ?? 0) + payment.amount);
  }
  const monthIndex = (month: string) =>
    Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  const monthKey = (index: number) =>
    `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
  const paymentMonths = [...byMonth.keys()].sort();
  const monthly: { month: string; total: number }[] = [];
  if (paymentMonths.length > 0) {
    const first = monthIndex(paymentMonths[0]!);
    const last = monthIndex(paymentMonths[paymentMonths.length - 1]!);
    for (let index = first; index <= last; index += 1) {
      const month = monthKey(index);
      monthly.push({ month, total: byMonth.get(month) ?? 0 });
    }
  }
  const currentMonth = monthly[monthly.length - 1];
  const previousMonth = monthly[monthly.length - 2];
  const collectedDelta =
    currentMonth && previousMonth && currentMonth.month === ctx.today.slice(0, 7)
      ? {
          current: currentMonth.total,
          previous: previousMonth.total,
          label: t("finance.charts.vsLastMonth"),
        }
      : undefined;
  const statusTone: Record<string, ChartTone> = {
    paid: "success",
    partially_paid: "warning",
    issued: "info",
    overdue: "destructive",
    draft: "muted",
    cancelled: "muted",
  };
  const displayStatuses = invoices.map((invoice) =>
    invoiceDisplayStatus(
      invoice,
      installments.filter((installment) => installment.invoice_id === invoice.id),
      ctx.today,
    ),
  );
  const statusCounts = Object.keys(statusTone)
    .map((status) => ({
      label: t(`finance.invoiceStatus.${status}`),
      value: displayStatuses.filter((display) => display === status).length,
      tone: statusTone[status]!,
    }))
    .filter((row) => row.value > 0);
  const kpis: Parameters<typeof KpiCard>[0][] = [
    {
      label: t("finance.kpi.invoiced"),
      value: money(ctx, s.invoiced_total),
      icon: FileText,
      tone: "primary",
      hint: `${s.invoice_count} ${t("finance.kpi.invoices")}`,
    },
    {
      label: t("finance.kpi.collected"),
      value: money(ctx, s.collected_total),
      icon: HandCoins,
      tone: "success",
      hint: `${s.paid_count} ${t("finance.kpi.paidInvoices")}`,
      sparkline: monthly.map((entry) => entry.total),
      sparklineLabel: t("finance.charts.monthlyCollected"),
      sparklineFormatValue: (value) => money(ctx, value),
      ...(collectedDelta ? { delta: collectedDelta } : {}),
    },
    {
      label: t("finance.kpi.outstanding"),
      value: money(ctx, s.outstanding_total),
      icon: Wallet,
      tone: "warning",
    },
    {
      label: t("finance.kpi.overdue"),
      value: money(ctx, s.overdue_total),
      icon: TriangleAlert,
      tone: "destructive",
      hint: `${s.overdue_students} ${t("finance.kpi.overdueStudents")}`,
    },
    {
      label: t("finance.kpi.discounts"),
      value: money(ctx, s.discount_total),
      icon: BadgePercent,
      tone: "info",
    },
    {
      label: t("finance.kpi.collectionRate"),
      value: rate === null ? "—" : percent(ctx, rate),
      icon: TrendingUp,
      tone: "success",
    },
  ];
  return (
    <div className="space-y-5">
      <div className="notebook-surface ledger-margin grid sm:grid-cols-2 xl:grid-cols-3">
        {kpis.map((kpi) => (
          <KpiCard
            key={kpi.label}
            {...kpi}
            locale={ctx.locale}
            surface="cell"
            className="border-t border-border first:border-t-0 sm:[&:nth-child(-n+2)]:border-t-0 sm:even:border-s xl:[&:nth-child(-n+3)]:border-t-0 xl:border-s xl:[&:nth-child(3n+1)]:border-s-0"
          />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <DonutChart
          title={t("finance.charts.collectionMix")}
          data={[
            { label: t("finance.kpi.collected"), value: s.collected_total, tone: "success" },
            {
              label: t("finance.charts.outstandingNotOverdue"),
              value: Math.max(0, s.outstanding_total - s.overdue_total),
              tone: "warning",
            },
            { label: t("finance.kpi.overdue"), value: s.overdue_total, tone: "destructive" },
          ]}
          formatValue={(value) => money(ctx, value)}
          centerLabel={t("finance.kpi.collectionRate")}
          centerValue={rate === null ? undefined : percent(ctx, rate)}
          locale={ctx.locale}
        />
        <div className="space-y-4">
          <CategoryBars
            title={t("finance.charts.invoiceStatus")}
            data={statusCounts}
            formatValue={(value) =>
              new Intl.NumberFormat(ctx.locale === "ar" ? "ar-SD-u-nu-latn" : "en-GB").format(value)
            }
            locale={ctx.locale}
          />
          {rate !== null ? (
            <section className="notebook-surface ledger-margin p-5">
              <SemanticProgress
                label={t("finance.kpi.collectionRate")}
                percent={rate}
                valueText={percent(ctx, rate)}
              />
            </section>
          ) : null}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("finance.recentInvoices")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {invoices.slice(0, 6).map((invoice) => (
              <div key={invoice.id} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  {invoice.invoice_number} · {ctx.studentName.get(invoice.student_id) ?? ""}
                </span>
                <span className="font-semibold tabular-nums">{money(ctx, invoice.balance)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("finance.recentPayments")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {payments.slice(0, 6).map((payment) => (
              <div key={payment.id} className="flex items-center justify-between gap-3 text-sm">
                <span>
                  {payment.receipt_number} · {ctx.studentName.get(payment.student_id) ?? ""}
                </span>
                <span className="font-semibold tabular-nums">{money(ctx, payment.amount)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
