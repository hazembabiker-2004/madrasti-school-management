// Pure domain logic for the Madrasti mobile app. No React, no network:
// every function here is unit-tested in logic.test.ts and mirrors the web
// contracts (attendance totals, published grade bands, invoice balances).

export type Locale = "ar" | "en";
export type AttendanceStatus = "present" | "absent" | "late" | "excused";

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "excused",
];

export type Mark = { studentId: string; status: AttendanceStatus | null; minutesLate: string };

/**
 * The letter written in the paper كشف beside each name — حاضر/غائب/متأخر/بعذر
 * — so a status is never carried by colour alone.
 */
export function markLetter(status: AttendanceStatus, locale: Locale): string {
  const letters: Record<Locale, Record<AttendanceStatus, string>> = {
    ar: { present: "ح", absent: "غ", late: "ت", excused: "ع" },
    en: { present: "P", absent: "A", late: "L", excused: "E" },
  };
  return letters[locale][status];
}

export type AttendanceTotals = {
  total: number;
  marked: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  /** Share of marked students who attended (present + late), 0..100. */
  percent: number | null;
};

export function attendanceTotals(marks: readonly Mark[]): AttendanceTotals {
  const count = (status: AttendanceStatus) => marks.filter((m) => m.status === status).length;
  const present = count("present");
  const absent = count("absent");
  const late = count("late");
  const excused = count("excused");
  const marked = present + absent + late + excused;
  const attended = present + late;
  const denominator = marked - excused;
  return {
    total: marks.length,
    marked,
    present,
    absent,
    late,
    excused,
    percent: denominator > 0 ? Math.round((attended / denominator) * 1000) / 10 : null,
  };
}

/** Late marks need whole minutes 1..600, exactly like the database guard. */
export function markError(mark: Mark): "minutes" | null {
  if (mark.status !== "late") return null;
  const minutes = Number(mark.minutesLate);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 600 ? null : "minutes";
}

export function canCloseRegister(marks: readonly Mark[]): boolean {
  return marks.length > 0 && marks.every((m) => m.status !== null && markError(m) === null);
}

export type GradeBand = "excellent" | "veryGood" | "good" | "pass" | "weak" | "fail";

export function gradeBand(percent: number | null): GradeBand | null {
  if (percent === null || Number.isNaN(percent)) return null;
  if (percent >= 90) return "excellent";
  if (percent >= 80) return "veryGood";
  if (percent >= 70) return "good";
  if (percent >= 60) return "pass";
  if (percent >= 50) return "weak";
  return "fail";
}

/**
 * Mean of subject percents that have a value; null when nothing
 * published. Two decimals, exactly like the web studentResults, so a
 * tie/band boundary never differs between phone and web.
 */
export function averagePercent(percents: readonly (number | null)[]): number | null {
  const values = percents.filter((p): p is number => p !== null && !Number.isNaN(p));
  if (values.length === 0) return null;
  return Math.round((values.reduce((sum, p) => sum + p, 0) / values.length) * 100) / 100;
}

/**
 * Page a PostgREST query to completion (the Data API silently caps a
 * response at 1000 rows, so a bare limit above that truncates).
 * Throws past the safety ceiling instead of truncating silently.
 * The caller's query must order deterministically with a unique
 * tiebreaker.
 */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
  maxRows = 50_000,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000)
    throw new RangeError(`pageSize must be between 1 and 1000; got ${pageSize}.`);
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (rows.length > maxRows)
      throw new Error(`fetchAllPages exceeded its safety ceiling of ${maxRows} rows.`);
    if (page.length < pageSize) return rows;
  }
}

/** Competitive ranking (1, 1, 3) over averages, highest first. */
export function competitiveRanks(averages: readonly (number | null)[]): (number | null)[] {
  return averages.map((value) => {
    if (value === null) return null;
    return 1 + averages.filter((other) => other !== null && other > value).length;
  });
}

export type InvoiceLike = {
  status: string;
  total: number;
  paid_total: number;
  balance: number;
  due_date: string | null;
};

export function isOverdue(invoice: InvoiceLike, today: string): boolean {
  return (
    invoice.balance > 0 &&
    invoice.due_date !== null &&
    invoice.due_date < today &&
    invoice.status !== "cancelled" &&
    invoice.status !== "draft"
  );
}

export function invoiceTotals(invoices: readonly InvoiceLike[], today: string) {
  const live = invoices.filter((i) => i.status !== "cancelled" && i.status !== "draft");
  return {
    count: live.length,
    billed: live.reduce((sum, i) => sum + Number(i.total), 0),
    collected: live.reduce((sum, i) => sum + Number(i.paid_total), 0),
    outstanding: live.reduce((sum, i) => sum + Number(i.balance), 0),
    overdueCount: live.filter((i) => isOverdue(i, today)).length,
    overdueAmount: live
      .filter((i) => isOverdue(i, today))
      .reduce((sum, i) => sum + Number(i.balance), 0),
  };
}

/** Sudan school week: 0 = Sunday .. 6 = Saturday, as stored by phase 10. */
export const DAY_NAMES: Record<Locale, readonly string[]> = {
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};

export function dayName(day: number, locale: Locale): string {
  return DAY_NAMES[locale][day] ?? String(day);
}

export function formatMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === "ar" ? "ar-SD" : "en-US", {
      style: "currency",
      currency: currency || "SDG",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-SD" : "en-US").format(value);
}

export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type PermRow = { permission_key: string; org_wide: boolean; branch_ids: string[] };

export function can(rows: readonly PermRow[], key: string): boolean {
  return rows.some((r) => r.permission_key === key);
}

export function canIn(rows: readonly PermRow[], key: string, branchId: string): boolean {
  return rows.some(
    (r) => r.permission_key === key && (r.org_wide || r.branch_ids.includes(branchId)),
  );
}
