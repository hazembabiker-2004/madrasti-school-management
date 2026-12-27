// Human summaries for a bundle: "٣ تحديثات: غياب، رسوم، جدول".
// Arabic-Indic digits and correct count grammar (واحد/اثنان/تحديثات/
// تحديثاً) so the line reads like a person wrote it, for every age.

import { CATEGORY_LABELS, CATEGORY_ORDER } from "./classify";
import type { CategoryGroup, NotificationCategory } from "./types";

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function arabicDigits(value: number): string {
  return String(value).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)] ?? d);
}

/** "تحديث واحد" / "تحديثان" / "٣ تحديثات" / "١٥ تحديثاً" */
export function arabicUpdateCount(total: number): string {
  if (total <= 0) return "لا تحديثات جديدة";
  if (total === 1) return "تحديث واحد";
  if (total === 2) return "تحديثان";
  if (total <= 10) return `${arabicDigits(total)} تحديثات`;
  return `${arabicDigits(total)} تحديثاً`;
}

const MAX_LISTED_CATEGORIES = 4;

function orderedCounts(
  counts: ReadonlyMap<NotificationCategory, number>,
): { category: NotificationCategory; count: number }[] {
  return CATEGORY_ORDER.filter((c) => (counts.get(c) ?? 0) > 0).map((category) => ({
    category,
    count: counts.get(category) ?? 0,
  }));
}

export function summarizeCountsAr(counts: ReadonlyMap<NotificationCategory, number>): string {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (total <= 0) return "لا تحديثات جديدة";
  const listed = orderedCounts(counts).slice(0, MAX_LISTED_CATEGORIES);
  const parts = listed.map(({ category, count }) =>
    count > 1
      ? `${CATEGORY_LABELS[category].ar} ×${arabicDigits(count)}`
      : CATEGORY_LABELS[category].ar,
  );
  if (orderedCounts(counts).length > MAX_LISTED_CATEGORIES) parts.push("وغيرها");
  return `${arabicUpdateCount(total)}: ${parts.join("، ")}`;
}

export function summarizeCountsEn(counts: ReadonlyMap<NotificationCategory, number>): string {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (total <= 0) return "No new updates";
  const listed = orderedCounts(counts).slice(0, MAX_LISTED_CATEGORIES);
  const parts = listed.map(({ category, count }) =>
    count > 1 ? `${CATEGORY_LABELS[category].en} ×${count}` : CATEGORY_LABELS[category].en,
  );
  if (orderedCounts(counts).length > MAX_LISTED_CATEGORIES) parts.push("and more");
  return `${total} ${total === 1 ? "update" : "updates"}: ${parts.join(", ")}`;
}

export function summarizeGroupsAr(groups: readonly CategoryGroup[]): string {
  return summarizeCountsAr(new Map(groups.map((g) => [g.category, g.total])));
}

export function summarizeGroupsEn(groups: readonly CategoryGroup[]): string {
  return summarizeCountsEn(new Map(groups.map((g) => [g.category, g.total])));
}
