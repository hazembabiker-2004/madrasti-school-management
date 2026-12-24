import { Text, View } from "react-native";

import {
  Card,
  rtl,
  Screen,
  StateView,
  useMadrastiColors,
  useMadrastiStyles,
} from "@/components/madrasti/ui";
import { fetchInvoices, fetchStudentNames } from "@/lib/madrasti/api";
import { t, type MessageKey } from "@/lib/madrasti/i18n";
import { formatMoney, invoiceTotals, isOverdue, todayIso } from "@/lib/madrasti/logic";
import { useSession } from "@/lib/madrasti/session";
import { useAsync } from "@/lib/madrasti/use-async";

const STATUS_KEYS: Record<string, MessageKey> = {
  draft: "draft",
  issued: "issued",
  partially_paid: "partially_paid",
  paid: "paid",
  cancelled: "cancelled",
};

export default function InvoicesScreen() {
  const { org, locale, can } = useSession();
  const dir = rtl(locale);
  const colors = useMadrastiColors();
  const styles = useMadrastiStyles();
  const orgId = org?.organization_id ?? "";
  const today = todayIso();

  const state = useAsync(async () => {
    if (!orgId) return null;
    const [invoices, names] = await Promise.all([fetchInvoices(orgId), fetchStudentNames(orgId)]);
    return { invoices, names };
  }, [orgId]);

  if (!can("finance.view")) {
    return (
      <Screen locale={locale} title={t(locale, "invoices")}>
        <StateView locale={locale} kind="denied" />
      </Screen>
    );
  }

  const invoices = state.data?.invoices ?? [];
  const totals = invoiceTotals(invoices, today);
  const currency = invoices[0]?.currency_code ?? "SDG";

  return (
    <Screen locale={locale} title={t(locale, "invoices")}>
      {state.loading ? <StateView locale={locale} kind="loading" /> : null}
      {state.error ? <StateView locale={locale} kind="error" onRetry={state.reload} /> : null}
      {state.data ? (
        <>
          <View style={[dir.row, { gap: 12, flexWrap: "wrap" }]}>
            {(
              [
                ["billed", totals.billed],
                ["collected", totals.collected],
                ["outstanding", totals.outstanding],
                ["overdue", totals.overdueAmount],
              ] as const
            ).map(([key, amount]) => (
              <Card key={key}>
                <Text style={[styles.figure, dir.align]}>
                  {formatMoney(amount, currency, locale)}
                </Text>
                <Text style={[styles.muted, dir.align]}>{t(locale, key)}</Text>
              </Card>
            ))}
          </View>
          {invoices.length === 0 ? <StateView locale={locale} kind="empty" /> : null}
          {invoices.map((invoice) => {
            const overdue = isOverdue(invoice, today);
            const statusKey = STATUS_KEYS[invoice.status];
            return (
              <Card key={invoice.id}>
                <View style={[dir.row, { justifyContent: "space-between" }]}>
                  <Text style={[styles.strong, dir.align]}>
                    {state.data?.names.get(invoice.student_id) ?? invoice.student_id.slice(0, 8)}
                  </Text>
                  <Text
                    style={{ color: overdue ? colors.absent : colors.muted, fontWeight: "700" }}
                  >
                    {overdue
                      ? t(locale, "overdue")
                      : statusKey
                        ? t(locale, statusKey)
                        : invoice.status}
                  </Text>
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
