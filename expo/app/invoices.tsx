import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { DaftarHelp } from "@/components/madrasti/daftar-help";
import {
  AvatarInitials,
  Btn,
  Card,
  Field,
  IconBadge,
  KpiCard,
  rtl,
  Screen,
  SectionTitle,
  Stamp,
  StateView,
  StatusChip,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import { fetchInvoices, fetchStudentNames, purgeRestrictedScreenCache } from "@/lib/madrasti/api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import {
  formatMoney,
  invoiceTotals,
  isOverdue,
  stripBidiControls,
  todayIso,
} from "@/lib/madrasti/logic";
import { searchArabic } from "@/lib/madrasti/arabic-search";
import { persona } from "@/lib/madrasti/roles";
import { useSession } from "@/lib/madrasti/session";
import { instantParts } from "@/lib/madrasti/live-ux";
import { useAsync } from "@/lib/madrasti/use-async";

const STATUS_KEYS: Record<string, MessageKey> = {
  draft: "draft",
  issued: "issued",
  partially_paid: "partially_paid",
  paid: "paid",
  cancelled: "cancelled",
};

export default function InvoicesScreen() {
  const { ready, session, org, locale, can, canAllWithoutDeny, perms, identityKey } = useSession();
  const [invoiceQuery, setInvoiceQuery] = useState("");
  // The filter text belongs to one user+organization (Expo-1).
  const [stateIdentity, setStateIdentity] = useState(identityKey);
  if (stateIdentity !== identityKey) {
    setStateIdentity(identityKey);
    setInvoiceQuery("");
  }
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const today = todayIso();

  // Pentest3-5: permission gate BEFORE any fetch. fetchInvoices /
  // fetchStudentNames write the encrypted offline cache, so a denied
  // user must never trigger them: no fetch, no cached copy left
  // behind by the denied screen. Losing the permission mid-session
  // also re-runs the loader (deps) and clears the in-memory data.
  // The invoice list is organization-wide, so the gate is stricter
  // than holding finance.view somewhere: only an org-wide grant with
  // no branch deny may fetch or render it. A branch-scoped finance
  // holder is refused this surface instead of seeing every branch's
  // invoices (and the purge below then removes any cached copy).
  const allowed = canAllWithoutDeny("finance.view");
  const state = useAsync<{
    invoices: Awaited<ReturnType<typeof fetchInvoices>>;
    names: Map<string, string>;
  } | null>(
    async (emit) => {
      if (!orgId || !allowed) return null;
      type Parts = {
        invoices: Awaited<ReturnType<typeof fetchInvoices>>;
        names: Map<string, string>;
      };
      const paint = instantParts<Parts, Parts>(emit, (parts) =>
        parts.invoices && parts.names ? { invoices: parts.invoices, names: parts.names } : null,
      );
      const invoices = await fetchInvoices(orgId, paint("invoices"));
      const names = await fetchStudentNames(
        orgId,
        invoices.map((invoice) => invoice.student_id),
        paint("names"),
      );
      return { invoices, names };
    },
    [orgId, allowed, perms],
  );

  // Student names are shared by invoices/results/attendance: they are
  // purged only when no permission that may show them remains.
  const namesOrphaned =
    !can("finance.view") &&
    !can("grades.view") &&
    !can("attendance.view") &&
    !can("attendance.record");
  // Denied (never permitted, or revoked mid-session): purge this
  // screen's cached reads so they do not outlive the permission.
  useEffect(() => {
    if (!allowed && orgId) {
      void purgeRestrictedScreenCache(orgId, "invoices", { studentNames: namesOrphaned });
    }
  }, [allowed, orgId, namesOrphaned]);

  // Deep-linked while signed out: go to login, fetch nothing.
  if (ready && !session) return <Redirect href="/login" />;
  if (!allowed) {
    return (
      <Screen locale={locale} title={t(locale, "invoices")}>
        <DaftarHelp
          screen="invoices"
          locale={locale}
          persona={persona(perms)}
          error={Boolean(state.error)}
        />
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  const invoices = state.data?.invoices ?? [];
  // Display-only forgiving filter by student name or invoice
  // number; totals always cover the whole ledger.
  const visibleInvoices = searchArabic(
    invoices,
    invoiceQuery,
    (invoice) => [
      { text: state.data?.names.get(invoice.student_id) ?? "", weight: 2 },
      invoice.invoice_number,
    ],
    { emptyQuery: "all" },
  ).map((result) => result.item);
  const totals = invoiceTotals(invoices, today);
  const currency = invoices[0]?.currency_code ?? "SDG";

  return (
    <Screen locale={locale} title={t(locale, "invoices")}>
      <DaftarHelp
        screen="invoices"
        locale={locale}
        persona={persona(perms)}
        error={Boolean(state.error)}
      />
      {state.loading && !state.data ? (
        <StateView
          locale={locale}
          kind="loading"
          orgName={org ? (locale === "ar" ? org.name : (org.name_en ?? org.name)) : undefined}
        />
      ) : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {state.data ? (
        <>
          {/* KPI trio of the invoices image: billed / collected / outstanding. */}
          <View style={[dir.row, { gap: 10 }]}>
            <KpiCard
              label={t(locale, "billed")}
              value={formatMoney(totals.billed, currency, locale)}
              tone="sand"
              icon="receipt"
            />
            <KpiCard
              label={t(locale, "collected")}
              value={formatMoney(totals.collected, currency, locale)}
              tone="green"
              icon="check"
            />
            <KpiCard
              label={t(locale, "outstanding")}
              value={formatMoney(totals.outstanding, currency, locale)}
              tone={totals.overdueAmount > 0 ? "rose" : "amber"}
              icon="wallet"
            />
          </View>
          {totals.overdueAmount > 0 ? (
            <StatusChip
              label={`${t(locale, "overdue")}: ${formatMoney(totals.overdueAmount, currency, locale)}`}
              tone="rose"
              icon="clock"
            />
          ) : null}
          <SectionTitle>{t(locale, "invoices")}</SectionTitle>
          {invoices.length > 8 || invoiceQuery ? (
            <Field
              label={t(locale, "searchInvoicesHint")}
              value={invoiceQuery}
              onChangeText={setInvoiceQuery}
              locale={locale}
            />
          ) : null}
          {invoices.length === 0 && !state.loading ? (
            <StateView locale={locale} kind="empty" />
          ) : null}
          {invoices.length > 0 && visibleInvoices.length === 0 ? (
            <StateView locale={locale} kind="empty" />
          ) : null}
          {visibleInvoices.map((invoice) => {
            const overdue = isOverdue(invoice, today);
            const statusKey = STATUS_KEYS[invoice.status];
            return (
              <Card key={invoice.id}>
                <View style={[dir.row, { alignItems: "center", gap: 12 }]}>
                  <IconBadge kind="receipt" tone={overdue ? "rose" : "green"} size={48} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={[styles.strong, dir.align]}>
                      {stripBidiControls(
                        state.data?.names.get(invoice.student_id) ?? invoice.student_id.slice(0, 8),
                      )}
                    </Text>
                    <AvatarInitials
                      name={state.data?.names.get(invoice.student_id) ?? invoice.student_id}
                      size={28}
                    />
                  </View>
                  {overdue ? (
                    <Stamp label={t(locale, "stampOverdue")} tone="rose" rect />
                  ) : invoice.status === "paid" ? (
                    <Stamp label={t(locale, "stampPaid")} rect />
                  ) : (
                    <StatusChip
                      label={statusKey ? t(locale, statusKey) : invoice.status}
                      tone="amber"
                    />
                  )}
                </View>
                <Text style={[styles.muted, dir.align]}>
                  {t(locale, "invoice")} {invoice.invoice_number}
                  {invoice.due_date ? ` · ${t(locale, "due")} ${invoice.due_date}` : ""}
                </Text>
                <Text style={[styles.strong, dir.align]}>
                  {t(locale, "balance")}:{" "}
                  {formatMoney(invoice.balance, invoice.currency_code, locale)}
                  {" · "}
                  {formatMoney(invoice.paid_total, invoice.currency_code, locale)} /{" "}
                  {formatMoney(invoice.total, invoice.currency_code, locale)}
                </Text>
              </Card>
            );
          })}
        </>
      ) : null}
    </Screen>
  );
}
