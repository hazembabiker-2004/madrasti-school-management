import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  TriangleAlert,
  BadgePercent,
  Ban,
  FileText,
  HandCoins,
  Plus,
  Printer,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { ConfirmAction } from "@/components/org/shared";
import {
  FilterSelect,
  SearchBox,
  SelectField,
  TableCard,
  TextField,
} from "@/components/school/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorKey } from "@/lib/errors";
import {
  collectionRate,
  discountTotal,
  FEE_CATEGORIES,
  formatMoney,
  invoiceDisplayStatus,
  isFinanceDraftDirty,
  linesSubtotal,
  PAYMENT_METHODS,
  splitInstallments,
  statementBalance,
  studentBalances,
  validateDiscount,
  validateFeeItem,
  validateInvoiceDraft,
  validatePayment,
  type FeeItem,
  type InvoiceInstallment,
  type InvoiceLineDraft,
  type StudentDiscount,
  type StudentInvoice,
  type StudentPayment,
} from "@/lib/finance";
import {
  cancelInvoice,
  createInvoice,
  discountsOptions,
  feeItemsOptions,
  financeSummaryOptions,
  installmentsOptions,
  invoiceLinesOptions,
  invoicesOptions,
  issueInvoice,
  paymentReceiptNumber,
  paymentsOptions,
  recordPayment,
  saveDiscount,
  saveFeeItem,
  setDiscountStatus,
  setFeeItemStatus,
  voidPayment,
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
import { fmtDate, fmtPercent, orgName as localizedOrgName, usePrefs } from "@/lib/prefs";
import { useCtx, useOrgPerms } from "@/lib/session";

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

type Ctx = {
  orgId: string;
  orgName: string;
  yearName: string;
  issuedBy?: string | undefined;
  currency: string;
  locale: string;
  today: string;
  studentName: Map<string, string>;
  branchName: Map<string, string>;
  canManage: boolean;
  canInvoice: boolean;
  canCollect: boolean;
  canCorrect: boolean;
  invalidate: () => void;
};

function money(ctx: Ctx, amount: number): string {
  return formatMoney(amount, ctx.currency, ctx.locale);
}

function percent(ctx: Ctx, value: number): string {
  return fmtPercent(value, ctx.locale === "ar" ? "ar" : "en", 1);
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "paid" || status === "completed" || status === "active") return "default";
  if (status === "overdue" || status === "cancelled" || status === "voided") return "destructive";
  if (status === "partially_paid" || status === "partial" || status === "issued")
    return "secondary";
  return "outline";
}

/**
 * Print isolation for finance dialogs (receipt slip, student
 * statement): while such a dialog is open, paper shows only its
 * `.finance-print-area` — never the fees page/table behind it.
 * Everything else at body level (app shell, dialog overlay, toasts)
 * is display:none in print, which also collapses its height so no
 * blank pages follow; the area itself is un-fixed and un-clipped.
 * Radix portals the dialog content straight onto <body>, so the area
 * IS a body child: `:has()` alone would not match it (it only sees
 * descendants) and would hide the slip itself — hence the explicit
 * `:not(.finance-print-area)` guard, plus the ancestor form in case
 * the portal target ever gains a wrapper. The dialog's own close (X)
 * button is a direct child of the area and never reaches paper.
 * Screen rendering is untouched, and the style unmounts with the
 * dialog, restoring normal whole-page printing.
 */
function FinancePrintIsolation() {
  return (
    <style>{`@media print {
      body > *:not(.finance-print-area):not(:has(.finance-print-area)) { display: none !important; }
      body > *:has(.finance-print-area) > *:not(.finance-print-area):not(:has(.finance-print-area)) { display: none !important; }
      .finance-print-area {
        position: static !important;
        inset: auto !important;
        transform: none !important;
        translate: none !important;
        width: 100% !important;
        max-width: none !important;
        max-height: none !important;
        overflow: visible !important;
        border: none !important;
        box-shadow: none !important;
      }
      .finance-print-area > button { display: none !important; }
    }`}</style>
  );
}

/**
 * Dirty guard for finance dialogs (phase-09/10 pattern): closing with
 * unsaved edits asks first, beforeunload warns, and a pending save
 * blocks closing entirely.
 */
function useDirtyGuard(dirty: boolean, pending: boolean, onClose: () => void) {
  const { t } = useTranslation();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const requestClose = () => {
    if (pending) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };
  const discardConfirm = (
    <ConfirmAction
      open={confirmDiscard}
      onOpenChange={setConfirmDiscard}
      title={t("finance.discardTitle")}
      body={t("finance.discardConfirm")}
      confirmLabel={t("finance.discardTitle")}
      onConfirm={() => {
        setConfirmDiscard(false);
        onClose();
      }}
    />
  );
  const unsavedBadge = dirty ? (
    <Badge variant="outline">{t("finance.unsavedChanges")}</Badge>
  ) : null;
  return { requestClose, discardConfirm, unsavedBadge };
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
  const summary = useQuery(financeSummaryOptions(orgId, effectiveYear));
  const invoices = useQuery(invoicesOptions(orgId, effectiveYear));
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
    summary,
    invoices,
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
  if (!s || s.invoice_count === 0) return <EmptyState title={t("finance.noData")} />;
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

function InvoicesTab({
  ctx,
  yearId,
  invoices,
  installments,
  payments,
  feeItems,
  discounts,
  students,
  terms,
}: {
  ctx: Ctx;
  yearId: string;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
  feeItems: FeeItem[];
  discounts: StudentDiscount[];
  students: { id: string; branch_id: string }[];
  terms: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [creating, setCreating] = useState(false);
  const [collecting, setCollecting] = useState<StudentInvoice | null>(null);
  const [cancelling, setCancelling] = useState<StudentInvoice | null>(null);
  const [statementStudent, setStatementStudent] = useState<string | null>(null);
  const [error, setError] = useState("");

  const rows = invoices
    .map((invoice) => ({
      invoice,
      display: invoiceDisplayStatus(
        invoice,
        installments.filter((i) => i.invoice_id === invoice.id),
        ctx.today,
      ),
    }))
    .filter(({ invoice, display }) => {
      if (status !== "all" && display !== status) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        invoice.invoice_number.toLowerCase().includes(q) ||
        (ctx.studentName.get(invoice.student_id) ?? "").toLowerCase().includes(q)
      );
    });

  const issue = useMutation({
    mutationFn: (id: string) => issueInvoice(id),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <SearchBox value={search} onChange={setSearch} label={t("finance.search")} />
        <FilterSelect
          value={status}
          onChange={setStatus}
          label={t("finance.statusFilter")}
          options={[
            { value: "all", label: t("finance.allStatuses") },
            ...["draft", "issued", "partially_paid", "paid", "overdue", "cancelled"].map((s) => ({
              value: s,
              label: t(`finance.invoiceStatus.${s}`),
            })),
          ]}
        />
        {ctx.canInvoice ? (
          <Button className="ms-auto" onClick={() => setCreating(true)}>
            <Plus className="me-2 size-4" />
            {t("finance.newInvoice")}
          </Button>
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("finance.noInvoices")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.number")}</TableHead>
                <TableHead>{t("finance.columns.student")}</TableHead>
                <TableHead>{t("finance.columns.branch")}</TableHead>
                <TableHead>{t("finance.columns.total")}</TableHead>
                <TableHead>{t("finance.columns.paid")}</TableHead>
                <TableHead>{t("finance.columns.balance")}</TableHead>
                <TableHead>{t("finance.columns.due")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ invoice, display }) => (
                <TableRow key={invoice.id}>
                  <TableCell className="font-medium">{invoice.invoice_number}</TableCell>
                  <TableCell>{ctx.studentName.get(invoice.student_id) ?? ""}</TableCell>
                  <TableCell>{ctx.branchName.get(invoice.branch_id) ?? ""}</TableCell>
                  <TableCell className="tabular-nums">{money(ctx, invoice.total)}</TableCell>
                  <TableCell className="tabular-nums">{money(ctx, invoice.paid_total)}</TableCell>
                  <TableCell className="font-semibold tabular-nums">
                    {money(ctx, invoice.balance)}
                  </TableCell>
                  <TableCell>{invoice.due_date ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(display)}>
                      {t(`finance.invoiceStatus.${display}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    <div className="flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setStatementStudent(invoice.student_id)}
                      >
                        {t("finance.statement")}
                      </Button>
                      {ctx.canInvoice && invoice.status === "draft" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={issue.isPending}
                          onClick={() => issue.mutate(invoice.id)}
                        >
                          {t("finance.issue")}
                        </Button>
                      ) : null}
                      {ctx.canCollect &&
                      invoice.balance > 0 &&
                      invoice.status !== "draft" &&
                      invoice.status !== "cancelled" ? (
                        <Button size="sm" onClick={() => setCollecting(invoice)}>
                          {t("finance.collect")}
                        </Button>
                      ) : null}
                      {ctx.canCorrect &&
                      invoice.status !== "cancelled" &&
                      invoice.paid_total === 0 ? (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setCancelling(invoice)}
                        >
                          {t("finance.cancel")}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating ? (
        <InvoiceDialog
          ctx={ctx}
          yearId={yearId}
          students={students}
          terms={terms}
          feeItems={feeItems.filter((i) => i.status === "active")}
          discounts={discounts}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {collecting ? (
        <CollectDialog ctx={ctx} invoice={collecting} onClose={() => setCollecting(null)} />
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={t("finance.cancel")}
          body={t("finance.cancelConfirm")}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            await cancelInvoice(cancelling.id, reason);
            ctx.invalidate();
          }}
        />
      ) : null}
      {statementStudent ? (
        <StatementDialog
          ctx={ctx}
          studentId={statementStudent}
          invoices={invoices.filter((i) => i.student_id === statementStudent)}
          installments={installments}
          payments={payments.filter((p) => p.student_id === statementStudent)}
          onClose={() => setStatementStudent(null)}
        />
      ) : null}
    </div>
  );
}

function InvoiceDialog({
  ctx,
  yearId,
  students,
  terms,
  feeItems,
  discounts,
  onClose,
}: {
  ctx: Ctx;
  yearId: string;
  students: { id: string; branch_id: string }[];
  terms: { id: string; name: string }[];
  feeItems: FeeItem[];
  discounts: StudentDiscount[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [studentId, setStudentId] = useState("");
  const [termId, setTermId] = useState("");
  const [lines, setLines] = useState<InvoiceLineDraft[]>([
    { feeItemId: "", description: "", quantity: "1", unitAmount: "" },
  ]);
  const [installments, setInstallments] = useState("1");
  const [firstDue, setFirstDue] = useState(ctx.today);
  const [interval, setIntervalMonths] = useState("1");
  const [issueNow, setIssueNow] = useState(true);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  // Stable for this dialog: retrying after a network failure returns
  // the invoice the first attempt created instead of a duplicate.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const subtotal = linesSubtotal(lines);
  const studentDiscounts = discounts.filter(
    (d) =>
      d.student_id === studentId && (d.academic_year_id === null || d.academic_year_id === yearId),
  );
  const discount = discountTotal(subtotal, studentDiscounts);
  const total = subtotal - discount;
  const draftErrors = validateInvoiceDraft({
    lines,
    installments,
    intervalMonths: interval,
    firstDue,
    notes,
  });
  const count =
    Number.isInteger(Number(installments)) &&
    Number(installments) >= 1 &&
    Number(installments) <= 60
      ? Number(installments)
      : 1;
  const preview = splitInstallments(total, count);
  const studentBranch = students.find((st) => st.id === studentId)?.branch_id;
  // Only fee items the RPC would accept for this student/year:
  // active, org-wide or this branch, any year or this year.
  const eligibleFeeItems = feeItems.filter(
    (item) =>
      item.status === "active" &&
      (item.branch_id === null || item.branch_id === studentBranch) &&
      (item.academic_year_id === null || item.academic_year_id === yearId),
  );

  const dirty = isFinanceDraftDirty(
    { studentId, termId, lines, installments, firstDue, interval, issueNow, notes },
    {
      studentId: "",
      termId: "",
      lines: [{ feeItemId: "", description: "", quantity: "1", unitAmount: "" }],
      installments: "1",
      firstDue: ctx.today,
      interval: "1",
      issueNow: true,
      notes: "",
    },
  );
  const save = useMutation({
    mutationFn: () =>
      createInvoice(ctx.orgId, {
        studentId,
        yearId,
        termId,
        lines,
        installments: count,
        firstDue,
        intervalMonths: Number(interval),
        issue: issueNow,
        notes,
        idempotencyKey,
      }),
    onSuccess: () => {
      ctx.invalidate();
      onClose();
    },
    onError: (e) => setError(t(errorKey(e))),
  });

  const setLine = (index: number, patch: Partial<InvoiceLineDraft>) =>
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const guard = useDirtyGuard(dirty, save.isPending, onClose);

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("finance.newInvoice")}</DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                id="inv-student"
                label={t("finance.student")}
                value={studentId}
                onChange={setStudentId}
                options={students.map((s) => ({
                  value: s.id,
                  label: ctx.studentName.get(s.id) ?? s.id,
                }))}
              />
              <SelectField
                id="inv-term"
                label={t("finance.term")}
                value={termId}
                onChange={setTermId}
                options={[
                  { value: "", label: t("finance.noTerm") },
                  ...terms.map((term) => ({ value: term.id, label: term.name })),
                ]}
              />
            </div>
            <div className="space-y-3">
              <Label>{t("finance.lines")}</Label>
              {lines.map((line, index) => (
                <div key={index} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4">
                  <SelectField
                    id={`line-item-${index}`}
                    label={t("finance.feeItem")}
                    value={line.feeItemId}
                    onChange={(value) => {
                      const item = feeItems.find((i) => i.id === value);
                      setLine(index, {
                        feeItemId: value,
                        description: item?.name ?? line.description,
                        unitAmount: item ? String(item.amount) : line.unitAmount,
                      });
                    }}
                    options={[
                      { value: "", label: t("finance.customLine") },
                      ...eligibleFeeItems.map((i) => ({
                        value: i.id,
                        label: `${i.name} (${money(ctx, i.amount)})`,
                      })),
                    ]}
                  />
                  <TextField
                    id={`line-desc-${index}`}
                    label={t("finance.description")}
                    value={line.description}
                    onChange={(value) => setLine(index, { description: value })}
                  />
                  <TextField
                    id={`line-qty-${index}`}
                    label={t("finance.quantity")}
                    type="number"
                    value={line.quantity}
                    onChange={(value) => setLine(index, { quantity: value })}
                  />
                  <TextField
                    id={`line-unit-${index}`}
                    label={t("finance.unitAmount")}
                    type="number"
                    value={line.unitAmount}
                    onChange={(value) => setLine(index, { unitAmount: value })}
                  />
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                disabled={lines.length >= 50}
                onClick={() =>
                  setLines((prev) =>
                    prev.length >= 50
                      ? prev
                      : [
                          ...prev,
                          { feeItemId: "", description: "", quantity: "1", unitAmount: "" },
                        ],
                  )
                }
              >
                <Plus className="me-2 size-4" />
                {t("finance.addLine")}
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                id="inv-inst"
                label={t("finance.installments")}
                type="number"
                value={installments}
                onChange={setInstallments}
              />
              <TextField
                id="inv-due"
                label={t("finance.firstDue")}
                type="date"
                value={firstDue}
                onChange={setFirstDue}
              />
              <TextField
                id="inv-interval"
                label={t("finance.intervalMonths")}
                type="number"
                value={interval}
                onChange={setIntervalMonths}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label htmlFor="inv-issue">{t("finance.issueNow")}</Label>
              <Switch id="inv-issue" checked={issueNow} onCheckedChange={setIssueNow} />
            </div>
            <TextField
              id="inv-notes"
              label={t("finance.notes")}
              value={notes}
              onChange={setNotes}
            />
            <div className="space-y-1 rounded-lg bg-muted/50 p-4 text-sm">
              <p className="flex justify-between">
                <span>{t("finance.subtotal")}</span>
                <span className="tabular-nums">{money(ctx, subtotal)}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.discount")}</span>
                <span className="tabular-nums">−{money(ctx, discount)}</span>
              </p>
              <p className="flex justify-between font-bold">
                <span>{t("finance.columns.total")}</span>
                <span className="tabular-nums">{money(ctx, total)}</span>
              </p>
              <p className="pt-2 text-xs text-muted-foreground">
                {t("finance.installmentPreview")}:{" "}
                {preview.map((amount) => money(ctx, amount)).join(" · ")}
              </p>
            </div>
            {error || Object.keys(draftErrors).length > 0 ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {error || t(`finance.validation.${Object.values(draftErrors)[0] ?? "invalid"}`)}
                </AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              disabled={save.isPending || !studentId || Object.keys(draftErrors).length > 0}
              onClick={() => {
                const first = Object.values(draftErrors)[0];
                if (first) setError(t(`finance.validation.${first}`));
                else save.mutate();
              }}
            >
              {t("finance.saveInvoice")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

function CollectDialog({
  ctx,
  invoice,
  onClose,
}: {
  ctx: Ctx;
  invoice: StudentInvoice;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(String(invoice.balance));
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [receivedOn, setReceivedOn] = useState(ctx.today);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  // Stable for this dialog: retrying after a network failure returns
  // the first receipt instead of collecting twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const errors = validatePayment({
    amount,
    balance: invoice.balance,
    method,
    receivedOn,
    today: ctx.today,
    reference,
    issuedOn: invoice.issued_on,
  });
  const dirty =
    receipt === null &&
    isFinanceDraftDirty(
      { amount, method, reference, receivedOn },
      { amount: String(invoice.balance), method: "cash", reference: "", receivedOn: ctx.today },
    );
  const save = useMutation({
    mutationFn: () =>
      recordPayment(invoice.id, { amount, method, reference, receivedOn, idempotencyKey }),
    onSuccess: async (paymentId) => {
      ctx.invalidate();
      // Show the issued receipt instead of closing silently; a
      // retried submit returns the same payment and receipt.
      setReceipt((await paymentReceiptNumber(paymentId)) ?? "");
    },
    onError: (e) => setError(t(errorKey(e))),
  });
  const guard = useDirtyGuard(dirty, save.isPending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("finance.collect")} · {invoice.invoice_number}
            </DialogTitle>
            <DialogDescription>
              {ctx.studentName.get(invoice.student_id) ?? ""} · {t("finance.columns.balance")}:{" "}
              {money(ctx, invoice.balance)}
            </DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending || receipt !== null} className="space-y-4">
            {receipt !== null ? (
              <Alert>
                <AlertDescription>
                  {receipt ? t("finance.receiptIssued", { receipt }) : t("finance.paymentSaved")}
                </AlertDescription>
              </Alert>
            ) : null}
            <TextField
              id="pay-amount"
              label={t("finance.columns.amount")}
              type="number"
              value={amount}
              onChange={setAmount}
              error={
                errors["amount"]
                  ? t(
                      `finance.validation.${errors["amount"] === "exceeds" ? "exceeds" : "invalid"}`,
                    )
                  : undefined
              }
            />
            <SelectField
              id="pay-method"
              label={t("finance.columns.method")}
              value={method}
              onChange={setMethod}
              options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`finance.method.${m}`) }))}
            />
            <TextField
              id="pay-ref"
              label={t("finance.reference")}
              value={reference}
              onChange={setReference}
              error={
                errors["reference"] ? t(`finance.validation.${errors["reference"]}`) : undefined
              }
            />
            <TextField
              id="pay-date"
              label={t("finance.receivedOn")}
              type="date"
              value={receivedOn}
              onChange={setReceivedOn}
              error={
                errors["receivedOn"]
                  ? t(
                      errors["receivedOn"] === "beforeIssue"
                        ? "finance.validation.beforeIssue"
                        : "finance.validation.futureDate",
                    )
                  : undefined
              }
            />
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            {receipt === null ? (
              <Button
                disabled={save.isPending || Object.keys(errors).length > 0}
                onClick={() => save.mutate()}
              >
                <Receipt className="me-2 size-4" />
                {t("finance.savePayment")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

function ReasonDialog({
  title,
  body,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const guard = useDirtyGuard(reason.trim().length > 0, pending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{body}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={pending}>
            <TextField
              id="reason"
              label={t("finance.columns.reason")}
              value={reason}
              onChange={setReason}
              error={reason.trim() ? undefined : t("finance.validation.reasonRequired")}
            />
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </fieldset>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              variant="destructive"
              disabled={pending || !reason.trim()}
              onClick={() => {
                setPending(true);
                onConfirm(reason)
                  .then(onClose)
                  .catch((e: unknown) => setError(t(errorKey(e))))
                  .finally(() => setPending(false));
              }}
            >
              <Ban className="me-2 size-4" />
              {t("finance.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

function PaymentsTab({
  ctx,
  payments,
  invoices,
}: {
  ctx: Ctx;
  payments: StudentPayment[];
  invoices: StudentInvoice[];
}) {
  const { t } = useTranslation();
  const [voiding, setVoiding] = useState<StudentPayment | null>(null);
  const [receipt, setReceipt] = useState<StudentPayment | null>(null);
  const invoiceNumber = new Map(invoices.map((i) => [i.id, i.invoice_number]));
  if (payments.length === 0) return <EmptyState title={t("finance.noPayments")} />;
  return (
    <div className="space-y-4">
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("finance.columns.receipt")}</TableHead>
              <TableHead>{t("finance.columns.student")}</TableHead>
              <TableHead>{t("finance.columns.number")}</TableHead>
              <TableHead>{t("finance.columns.amount")}</TableHead>
              <TableHead>{t("finance.columns.method")}</TableHead>
              <TableHead>{t("finance.columns.date")}</TableHead>
              <TableHead>{t("finance.columns.status")}</TableHead>
              <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.map((payment) => (
              <TableRow key={payment.id}>
                <TableCell className="font-medium">{payment.receipt_number}</TableCell>
                <TableCell>{ctx.studentName.get(payment.student_id) ?? ""}</TableCell>
                <TableCell>{invoiceNumber.get(payment.invoice_id) ?? ""}</TableCell>
                <TableCell className="tabular-nums">{money(ctx, payment.amount)}</TableCell>
                <TableCell>{t(`finance.method.${payment.method}`)}</TableCell>
                <TableCell>{payment.received_on}</TableCell>
                <TableCell>
                  <Badge variant={statusVariant(payment.status)}>
                    {t(`finance.paymentStatus.${payment.status}`)}
                  </Badge>
                </TableCell>
                <TableCell className="print:hidden">
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => setReceipt(payment)}>
                      {t("finance.receiptTitle")}
                    </Button>
                    {ctx.canCorrect && payment.status === "completed" ? (
                      <Button size="sm" variant="destructive" onClick={() => setVoiding(payment)}>
                        {t("finance.void")}
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      {voiding ? (
        <ReasonDialog
          title={t("finance.void")}
          body={t("finance.voidConfirm")}
          onClose={() => setVoiding(null)}
          onConfirm={async (reason) => {
            await voidPayment(voiding.id, reason);
            ctx.invalidate();
          }}
        />
      ) : null}
      {receipt ? (
        <Dialog open onOpenChange={(open) => !open && setReceipt(null)}>
          <DialogContent className="finance-print-area sm:max-w-md">
            <FinancePrintIsolation />
            <DialogHeader className="print:hidden">
              <DialogTitle>
                {t("finance.receiptTitle")} · {receipt.receipt_number}
              </DialogTitle>
              <DialogDescription>{ctx.studentName.get(receipt.student_id) ?? ""}</DialogDescription>
            </DialogHeader>
            <PrintHeader
              title={`${t("finance.receiptTitle")} · ${receipt.receipt_number}`}
              organization={ctx.orgName}
              branch={ctx.branchName.get(receipt.branch_id) ?? ""}
              scope={`${ctx.studentName.get(receipt.student_id) ?? ""} · ${ctx.yearName}`}
              issuedBy={ctx.issuedBy}
            />
            <div className="receipt-slip space-y-2 p-4 text-sm">
              {receipt.status === "voided" ? (
                <p className="pb-1 text-center">
                  <span className="stamp-outline inline-block -rotate-6 px-4 py-1 text-base font-bold text-destructive">
                    {t("finance.paymentStatus.voided")}
                  </span>
                </p>
              ) : null}
              <p className="flex justify-between">
                <span>{t("finance.columns.student")}</span>
                <span>{ctx.studentName.get(receipt.student_id) ?? ""}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.status")}</span>
                <Badge variant={statusVariant(receipt.status)}>
                  {t(`finance.paymentStatus.${receipt.status}`)}
                </Badge>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.amount")}</span>
                <strong className="tabular-nums">{money(ctx, receipt.amount)}</strong>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.method")}</span>
                <span>{t(`finance.method.${receipt.method}`)}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.date")}</span>
                <span>{fmtDate(receipt.received_on, ctx.locale === "ar" ? "ar" : "en")}</span>
              </p>
              <p className="flex justify-between">
                <span>{t("finance.columns.number")}</span>
                <span>{invoiceNumber.get(receipt.invoice_id) ?? ""}</span>
              </p>
              {receipt.reference ? (
                <p className="flex justify-between">
                  <span>{t("finance.reference")}</span>
                  <span>{receipt.reference}</span>
                </p>
              ) : null}
              {receipt.status === "voided" && receipt.void_reason ? (
                <p className="flex justify-between gap-4">
                  <span>{t("finance.columns.reason")}</span>
                  <span className="text-end font-medium text-destructive">
                    {receipt.void_reason}
                  </span>
                </p>
              ) : null}
              <p className="sign-line mt-8 text-xs text-muted-foreground">
                {t("common.receivedBy")} · {t("common.signature")}
              </p>
            </div>
            <PrintFooter issuedBy={ctx.issuedBy} />
            <DialogFooter className="print:hidden">
              <Button variant="outline" onClick={() => setReceipt(null)}>
                {t("finance.close")}
              </Button>
              <Button onClick={() => window.print()}>
                <Printer className="me-2 size-4" />
                {t("finance.print")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function ItemsTab({
  ctx,
  items,
  branches,
  gradeLevels,
  years,
}: {
  ctx: Ctx;
  items: FeeItem[];
  branches: { id: string; name: string }[];
  gradeLevels: { id: string; name: string }[];
  years: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<FeeItem | "new" | null>(null);
  const [archiving, setArchiving] = useState<FeeItem | null>(null);
  const [error, setError] = useState("");
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setFeeItemStatus(id, status),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });
  return (
    <div className="space-y-4">
      {ctx.canManage ? (
        <div className="flex print:hidden">
          <Button className="ms-auto" onClick={() => setEditing("new")}>
            <Plus className="me-2 size-4" />
            {t("finance.addItem")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {items.length === 0 ? (
        <EmptyState title={t("finance.noItems")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.name")}</TableHead>
                <TableHead>{t("finance.columns.code")}</TableHead>
                <TableHead>{t("finance.itemCategory")}</TableHead>
                <TableHead>{t("finance.columns.branch")}</TableHead>
                <TableHead>{t("finance.year")}</TableHead>
                <TableHead>{t("finance.columns.amount")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.name}</TableCell>
                  <TableCell>{item.code}</TableCell>
                  <TableCell>{t(`finance.category.${item.category}`)}</TableCell>
                  <TableCell>
                    {item.branch_id
                      ? (ctx.branchName.get(item.branch_id) ?? "")
                      : t("finance.allBranches")}
                  </TableCell>
                  <TableCell>
                    {item.academic_year_id
                      ? (years.find((y) => y.id === item.academic_year_id)?.name ?? "")
                      : t("finance.allYears")}
                  </TableCell>
                  <TableCell className="tabular-nums">{money(ctx, item.amount)}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(item.status)}>
                      {t(`timetable.roomStatus.${item.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    {ctx.canManage && item.status !== "archived" ? (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing(item)}>
                          {t("finance.editItem")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setStatus.mutate({
                              id: item.id,
                              status: item.status === "active" ? "inactive" : "active",
                            })
                          }
                        >
                          {item.status === "active"
                            ? t("finance.deactivate")
                            : t("finance.reactivate")}
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => setArchiving(item)}>
                          {t("finance.archive")}
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {editing ? (
        <ItemDialog
          ctx={ctx}
          item={editing === "new" ? null : editing}
          branches={branches}
          gradeLevels={gradeLevels}
          years={years}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmAction
        open={Boolean(archiving)}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("finance.archive")}
        body={t("finance.archiveConfirm")}
        confirmLabel={t("finance.archive")}
        pending={setStatus.isPending}
        onConfirm={() => {
          if (archiving) setStatus.mutate({ id: archiving.id, status: "archived" });
          setArchiving(null);
        }}
      />
    </div>
  );
}

function ItemDialog({
  ctx,
  item,
  branches,
  gradeLevels,
  years,
  onClose,
}: {
  ctx: Ctx;
  item: FeeItem | null;
  branches: { id: string; name: string }[];
  gradeLevels: { id: string; name: string }[];
  years: { id: string; name: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [category, setCategory] = useState(item?.category ?? "tuition");
  const [amount, setAmount] = useState(item ? String(item.amount) : "");
  const [branchId, setBranchId] = useState(item?.branch_id ?? "");
  const [gradeLevelId, setGradeLevelId] = useState(item?.grade_level_id ?? "");
  const [yearId, setYearId] = useState(item?.academic_year_id ?? "");
  const [error, setError] = useState("");
  const errors = validateFeeItem({ name, code, category, amount });
  const dirty = isFinanceDraftDirty(
    { name, code, category, amount, branchId, gradeLevelId, yearId },
    {
      name: item?.name ?? "",
      code: item?.code ?? "",
      category: item?.category ?? "tuition",
      amount: item ? String(item.amount) : "",
      branchId: item?.branch_id ?? "",
      gradeLevelId: item?.grade_level_id ?? "",
      yearId: item?.academic_year_id ?? "",
    },
  );
  const save = useMutation({
    mutationFn: () =>
      saveFeeItem(ctx.orgId, item?.id ?? null, {
        branchId,
        gradeLevelId,
        yearId,
        name,
        code,
        category,
        amount,
      }),
    onSuccess: () => {
      ctx.invalidate();
      onClose();
    },
    onError: (e) => setError(t(errorKey(e))),
  });
  const guard = useDirtyGuard(dirty, save.isPending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{item ? t("finance.editItem") : t("finance.addItem")}</DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="fee-name"
              label={t("finance.itemName")}
              value={name}
              onChange={setName}
              error={errors["name"] ? t("finance.validation.required") : undefined}
            />
            <TextField
              id="fee-code"
              label={t("finance.itemCode")}
              value={code}
              onChange={setCode}
              error={errors["code"] ? t("finance.validation.invalid") : undefined}
            />
            <SelectField
              id="fee-cat"
              label={t("finance.itemCategory")}
              value={category}
              onChange={setCategory}
              options={FEE_CATEGORIES.map((c) => ({ value: c, label: t(`finance.category.${c}`) }))}
            />
            <TextField
              id="fee-amount"
              label={t("finance.itemAmount")}
              type="number"
              value={amount}
              onChange={setAmount}
              error={errors["amount"] ? t("finance.validation.invalid") : undefined}
            />
            <SelectField
              id="fee-branch"
              label={t("finance.branchOptional")}
              value={branchId}
              onChange={setBranchId}
              options={[
                { value: "", label: t("finance.allBranches") },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
            <SelectField
              id="fee-grade"
              label={t("finance.gradeOptional")}
              value={gradeLevelId}
              onChange={setGradeLevelId}
              options={[
                { value: "", label: t("finance.allBranches") },
                ...gradeLevels.map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
            <SelectField
              id="fee-year"
              label={t("finance.yearOptional")}
              value={yearId}
              onChange={setYearId}
              options={[
                { value: "", label: t("finance.allYears") },
                ...years.map((y) => ({ value: y.id, label: y.name })),
              ]}
            />
          </fieldset>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              disabled={save.isPending || !dirty || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("finance.saveItem")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

function DiscountsTab({
  ctx,
  discounts,
  students,
  years,
}: {
  ctx: Ctx;
  discounts: StudentDiscount[];
  students: { id: string }[];
  years: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<StudentDiscount | "new" | null>(null);
  const [archiving, setArchiving] = useState<StudentDiscount | null>(null);
  const [error, setError] = useState("");
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => setDiscountStatus(id, status),
    onSuccess: ctx.invalidate,
    onError: (e) => setError(t(errorKey(e))),
  });
  return (
    <div className="space-y-4">
      {ctx.canManage ? (
        <div className="flex print:hidden">
          <Button className="ms-auto" onClick={() => setEditing("new")}>
            <Plus className="me-2 size-4" />
            {t("finance.addDiscount")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {discounts.length === 0 ? (
        <EmptyState title={t("finance.noDiscounts")} />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("finance.columns.student")}</TableHead>
                <TableHead>{t("finance.year")}</TableHead>
                <TableHead>{t("finance.columns.kind")}</TableHead>
                <TableHead>{t("finance.columns.value")}</TableHead>
                <TableHead>{t("finance.columns.reason")}</TableHead>
                <TableHead>{t("finance.columns.status")}</TableHead>
                <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {discounts.map((discount) => (
                <TableRow key={discount.id}>
                  <TableCell className="font-medium">
                    {ctx.studentName.get(discount.student_id) ?? ""}
                  </TableCell>
                  <TableCell>
                    {discount.academic_year_id
                      ? (years.find((y) => y.id === discount.academic_year_id)?.name ?? "")
                      : t("finance.allYears")}
                  </TableCell>
                  <TableCell>{t(`finance.discountKind.${discount.kind}`)}</TableCell>
                  <TableCell className="tabular-nums">
                    {discount.kind === "percent"
                      ? percent(ctx, discount.value)
                      : money(ctx, discount.value)}
                  </TableCell>
                  <TableCell>{discount.reason}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(discount.status)}>
                      {t(`timetable.roomStatus.${discount.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="print:hidden">
                    {ctx.canManage && discount.status !== "archived" ? (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing(discount)}>
                          {t("finance.editDiscount")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setStatus.mutate({
                              id: discount.id,
                              status: discount.status === "active" ? "inactive" : "active",
                            })
                          }
                        >
                          {discount.status === "active"
                            ? t("finance.deactivate")
                            : t("finance.reactivate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setArchiving(discount)}
                        >
                          {t("finance.archive")}
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {editing ? (
        <DiscountDialog
          ctx={ctx}
          discount={editing === "new" ? null : editing}
          students={students}
          years={years}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmAction
        open={Boolean(archiving)}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("finance.archive")}
        body={t("finance.archiveConfirm")}
        confirmLabel={t("finance.archive")}
        pending={setStatus.isPending}
        onConfirm={() => {
          if (archiving) setStatus.mutate({ id: archiving.id, status: "archived" });
          setArchiving(null);
        }}
      />
    </div>
  );
}

function DiscountDialog({
  ctx,
  discount,
  students,
  years,
  onClose,
}: {
  ctx: Ctx;
  discount: StudentDiscount | null;
  students: { id: string }[];
  years: { id: string; name: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [studentId, setStudentId] = useState(discount?.student_id ?? "");
  const [yearId, setYearId] = useState(discount?.academic_year_id ?? "");
  const [kind, setKind] = useState(discount?.kind ?? "percent");
  const [value, setValue] = useState(discount ? String(discount.value) : "");
  const [reason, setReason] = useState(discount?.reason ?? "");
  const [error, setError] = useState("");
  const errors = validateDiscount({ kind, value, reason });
  const dirty = isFinanceDraftDirty(
    { studentId, yearId, kind, value, reason },
    {
      studentId: discount?.student_id ?? "",
      yearId: discount?.academic_year_id ?? "",
      kind: discount?.kind ?? "percent",
      value: discount ? String(discount.value) : "",
      reason: discount?.reason ?? "",
    },
  );
  const save = useMutation({
    mutationFn: () =>
      saveDiscount(ctx.orgId, discount?.id ?? null, { studentId, yearId, kind, value, reason }),
    onSuccess: () => {
      ctx.invalidate();
      onClose();
    },
    onError: (e) => setError(t(errorKey(e))),
  });
  const guard = useDirtyGuard(dirty, save.isPending, onClose);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && guard.requestClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {discount ? t("finance.editDiscount") : t("finance.addDiscount")}
            </DialogTitle>
            <DialogDescription>{t("finance.subtitle")}</DialogDescription>
            {guard.unsavedBadge}
          </DialogHeader>
          <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
            {discount ? (
              // The RPC refuses a student change on edit, so the student
              // is shown as a fixed name — never an editable selector
              // that only fails at save time.
              <div className="space-y-2">
                <Label htmlFor="disc-student-fixed">{t("finance.student")}</Label>
                <p
                  id="disc-student-fixed"
                  aria-readonly="true"
                  className="flex min-h-10 items-center rounded-md border border-input bg-muted/50 px-3 text-sm font-medium"
                >
                  {ctx.studentName.get(discount.student_id) ?? ""}
                </p>
              </div>
            ) : (
              <SelectField
                id="disc-student"
                label={t("finance.student")}
                value={studentId}
                onChange={setStudentId}
                options={students.map((s) => ({
                  value: s.id,
                  label: ctx.studentName.get(s.id) ?? s.id,
                }))}
              />
            )}
            <SelectField
              id="disc-year"
              label={t("finance.yearOptional")}
              value={yearId}
              onChange={setYearId}
              options={[
                { value: "", label: t("finance.allYears") },
                ...years.map((y) => ({ value: y.id, label: y.name })),
              ]}
            />
            <SelectField
              id="disc-kind"
              label={t("finance.columns.kind")}
              value={kind}
              onChange={setKind}
              options={["percent", "fixed"].map((k) => ({
                value: k,
                label: t(`finance.discountKind.${k}`),
              }))}
            />
            <TextField
              id="disc-value"
              label={t("finance.columns.value")}
              type="number"
              value={value}
              onChange={setValue}
              error={errors["value"] ? t("finance.validation.invalid") : undefined}
            />
            <TextField
              id="disc-reason"
              label={t("finance.columns.reason")}
              value={reason}
              onChange={setReason}
              error={errors["reason"] ? t("finance.validation.reasonRequired") : undefined}
            />
          </fieldset>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={save.isPending} onClick={guard.requestClose}>
              {t("finance.close")}
            </Button>
            <Button
              disabled={save.isPending || !dirty || !studentId || Object.keys(errors).length > 0}
              onClick={() => save.mutate()}
            >
              {t("finance.saveDiscount")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.discardConfirm}
    </>
  );
}

function ArrearsTab({
  ctx,
  invoices,
  installments,
  payments,
}: {
  ctx: Ctx;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
}) {
  const { t } = useTranslation();
  const [statementStudent, setStatementStudent] = useState<string | null>(null);
  const rows = studentBalances(invoices, installments, ctx.today).filter((r) => r.balance > 0);
  if (rows.length === 0) return <EmptyState title={t("finance.noArrears")} />;
  return (
    <div className="space-y-4">
      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("finance.columns.student")}</TableHead>
              <TableHead>{t("finance.columns.invoiced")}</TableHead>
              <TableHead>{t("finance.columns.paid")}</TableHead>
              <TableHead>{t("finance.columns.balance")}</TableHead>
              <TableHead>{t("finance.columns.overdue")}</TableHead>
              <TableHead className="print:hidden">{t("finance.columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.studentId}>
                <TableCell className="font-medium">
                  {ctx.studentName.get(row.studentId) ?? ""}
                </TableCell>
                <TableCell className="tabular-nums">{money(ctx, row.invoiced)}</TableCell>
                <TableCell className="tabular-nums">{money(ctx, row.paid)}</TableCell>
                <TableCell className="font-semibold tabular-nums">
                  {money(ctx, row.balance)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {row.overdue > 0 ? (
                    <Badge variant="destructive">{money(ctx, row.overdue)}</Badge>
                  ) : (
                    money(ctx, 0)
                  )}
                </TableCell>
                <TableCell className="print:hidden">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setStatementStudent(row.studentId)}
                  >
                    {t("finance.statement")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      {statementStudent ? (
        <StatementDialog
          ctx={ctx}
          studentId={statementStudent}
          invoices={invoices.filter((i) => i.student_id === statementStudent)}
          installments={installments}
          payments={payments.filter((p) => p.student_id === statementStudent)}
          onClose={() => setStatementStudent(null)}
        />
      ) : null}
    </div>
  );
}

function StatementDialog({
  ctx,
  studentId,
  invoices,
  installments,
  payments,
  onClose,
}: {
  ctx: Ctx;
  studentId: string;
  invoices: StudentInvoice[];
  installments: InvoiceInstallment[];
  payments: StudentPayment[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(
    invoices.find((i) => i.status !== "draft" && i.status !== "cancelled")?.id ??
      invoices[0]?.id ??
      "",
  );
  const lines = useQuery(invoiceLinesOptions(ctx.orgId, selected));
  // Same figure as the arrears board: studentBalances via
  // statementBalance (drafts/cancelled excluded, cent-rounded).
  const totalBalance = statementBalance(invoices, installments, ctx.today, studentId);
  const studentName = ctx.studentName.get(studentId) ?? "";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="finance-print-area max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <FinancePrintIsolation />
        <DialogHeader className="print:hidden">
          <DialogTitle>
            {t("finance.statementTitle")} · {studentName}
          </DialogTitle>
          <DialogDescription>
            {t("finance.columns.balance")}: {money(ctx, totalBalance)}
          </DialogDescription>
        </DialogHeader>
        <PrintHeader
          title={t("finance.statementTitle")}
          organization={ctx.orgName}
          branch={
            [...new Set(invoices.map((i) => ctx.branchName.get(i.branch_id) ?? ""))]
              .filter(Boolean)
              .join(" · ") || t("finance.allBranches")
          }
          scope={`${studentName} · ${ctx.yearName}`}
          issuedBy={ctx.issuedBy}
        />
        <div className="space-y-5">
          <p className="flex items-center justify-between rounded-lg border p-3 text-sm">
            <span>
              {t("finance.columns.student")}: <strong>{studentName}</strong>
            </span>
            <span>
              {t("finance.columns.balance")}:{" "}
              <strong className="tabular-nums">{money(ctx, totalBalance)}</strong>
            </span>
          </p>
          <div>
            <h3 className="mb-2 font-semibold">{t("finance.statementInvoices")}</h3>
            {invoices.length === 0 ? (
              <EmptyState title={t("finance.noInvoices")} />
            ) : (
              <div className="space-y-2">
                {invoices.map((invoice) => (
                  <button
                    key={invoice.id}
                    type="button"
                    onClick={() => setSelected(invoice.id)}
                    aria-pressed={selected === invoice.id}
                    className={`flex w-full items-center justify-between rounded-lg border p-3 text-start text-sm print:hidden ${selected === invoice.id ? "border-primary bg-primary/5" : ""}`}
                  >
                    <span className="flex items-center gap-2">
                      {invoice.invoice_number}
                      <Badge variant={statusVariant(invoice.status)}>
                        {t(`finance.invoiceStatus.${invoice.status}`)}
                      </Badge>
                    </span>
                    <span className="tabular-nums">
                      {money(ctx, invoice.paid_total)} / {money(ctx, invoice.total)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {selected ? (
              <p className="mt-3 hidden text-sm font-semibold print:block">
                {t("finance.lines")} ·{" "}
                {invoices.find((i) => i.id === selected)?.invoice_number ?? ""}
              </p>
            ) : null}
            {selected && lines.isPending ? (
              <LoadingState variant="list" rows={3} className="mt-3" />
            ) : selected && lines.isError ? (
              <ErrorState
                title={t("finance.lines")}
                className="mt-3"
                onRetry={() => void lines.refetch()}
              />
            ) : lines.data && lines.data.length > 0 ? (
              <div className="mt-3 space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
                {lines.data.map((line) => (
                  <p key={line.id} className="flex justify-between">
                    <span>
                      {line.description} × {line.quantity}
                    </span>
                    <span className="tabular-nums">{money(ctx, line.amount)}</span>
                  </p>
                ))}
              </div>
            ) : selected ? (
              <EmptyState title={t("finance.noData")} className="mt-3" />
            ) : null}
          </div>
          <div>
            <h3 className="mb-2 font-semibold">{t("finance.statementPayments")}</h3>
            <div className="space-y-2">
              {payments.map((payment) => {
                const voided = payment.status === "voided";
                return (
                  <div
                    key={payment.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <span className="space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        {payment.receipt_number} ·{" "}
                        {fmtDate(payment.received_on, ctx.locale === "ar" ? "ar" : "en")} ·{" "}
                        {t(`finance.method.${payment.method}`)}
                        <Badge variant={statusVariant(payment.status)}>
                          {t(`finance.paymentStatus.${payment.status}`)}
                        </Badge>
                      </span>
                      {voided && payment.void_reason ? (
                        <span className="block text-xs font-medium text-destructive">
                          {t("finance.columns.reason")}: {payment.void_reason}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${voided ? "text-muted-foreground line-through" : ""}`}
                    >
                      {money(ctx, payment.amount)}
                    </span>
                  </div>
                );
              })}
              {payments.length === 0 ? <EmptyState title={t("finance.noPayments")} /> : null}
            </div>
          </div>
        </div>
        <PrintFooter issuedBy={ctx.issuedBy} />
        <DialogFooter className="print:hidden">
          <Button variant="outline" onClick={onClose}>
            {t("finance.close")}
          </Button>
          <Button
            // Product decision (g31-01, documented in teamA report):
            // an official zero-balance statement IS printable -- a
            // guardian may need proof of no dues. The sheet is
            // explicit, not blank: letterhead, student, zero balance,
            // and the printed "no invoices" / "no payments" states.
            // Only unresolved invoice lines still block printing.
            disabled={Boolean(selected) && (lines.isPending || lines.isError)}
            onClick={() => window.print()}
          >
            <Printer className="me-2 size-4" />
            {t("finance.print")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
