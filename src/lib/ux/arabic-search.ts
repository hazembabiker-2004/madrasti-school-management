/**
 * Forgiving Arabic client search (audit item 8).
 *
 * The normalisation itself is NOT reimplemented here: it reuses
 * `normalizeSearchText` from `src/lib/notifications.ts`, which already
 * folds hamza forms (إ أ آ ٱ → ا, ؤ → و, ئ → ي), teh marbuta (ة → ه),
 * alef maksura (ى → ي), strips diacritics/tatweel/bidi controls, and
 * maps Arabic-Indic (٠-٩) and Eastern (۰-۹) digits to Latin digits.
 * This module adds only what ranking needs on top: punctuation folding,
 * standalone-hamza folding, definite-article (ال) tolerance, tokenised
 * AND matching, and a stable score order.
 *
 * Why client-side: the global search goes to the server, where raw
 * `ilike` means «احمد» does not find «أحمد» and «فاطمه» does not find
 * «فاطمة». Until a normalised column/index lands in a migration, the
 * integration is to widen the server query (or fetch the candidate set
 * the screen already has, as student/staff lists do) and re-rank/filter
 * with `searchArabic` here. The same function serves local lists
 * directly. It never mutates its input and returns a new array.
 */

import { normalizeSearchText } from "@/lib/notifications";

/**
 * Normalise text for forgiving Arabic matching: the shared
 * `normalizeSearchText`, plus standalone hamza (ء) removal — «مساء»
 * found by «مسا» — and punctuation folded to spaces so «أحمد-علي»,
 * «أحمد/علي» and «أحمد علي» tokenise identically.
 */
export function normalizeArabicSearch(value: string): string {
  return normalizeSearchText(value)
    .replace(/ء/g, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalised query/candidate tokens; empty text yields no tokens. */
export function arabicSearchTokens(value: string): string[] {
  const normalized = normalizeArabicSearch(value);
  return normalized === "" ? [] : normalized.split(" ");
}

/**
 * Token variants for matching: the token itself and, when it carries
 * the definite article, the bare form — «المدرسة» must be found by
 * «مدرسه» and «مدرسة» by «المدرسه». Short tokens keep only themselves
 * so «الى»/«الا» are never mangled.
 */
function tokenVariants(token: string): string[] {
  if (token.length > 3 && token.startsWith("ال")) return [token, token.slice(2)];
  return [token];
}

/** Best match quality of one query token against one candidate token. */
function tokenMatchScore(queryToken: string, candidateToken: string): number {
  let best = 0;
  for (const q of tokenVariants(queryToken)) {
    for (const c of tokenVariants(candidateToken)) {
      if (q === c) return 100;
      if (c.startsWith(q)) best = Math.max(best, 80);
      else if (q.length >= 2 && c.includes(q)) best = Math.max(best, 55);
    }
  }
  return best;
}

/**
 * Score one candidate text against a query. 0 means "does not match".
 * Every query token must match some candidate token (AND semantics, so
 * «احمد علي» never returns every «علي»), order-free. Whole-text exact
 * and prefix matches outrank token matches, and shorter candidates win
 * ties, so «أحمد» ranks above «أحمد محمد علي» for the query «احمد».
 */
export function scoreArabicMatch(query: string, candidate: string): number {
  const q = normalizeArabicSearch(query);
  const c = normalizeArabicSearch(candidate);
  if (q === "" || c === "") return 0;
  if (q === c) return 1000;
  const queryTokens = q.split(" ");
  const candidateTokens = c.split(" ");
  let total = 0;
  for (const queryToken of queryTokens) {
    let best = 0;
    for (const candidateToken of candidateTokens) {
      best = Math.max(best, tokenMatchScore(queryToken, candidateToken));
    }
    if (best === 0) return 0;
    total += best;
  }
  let score = total / queryTokens.length;
  if (c.startsWith(q)) score += 120;
  else if (c.includes(q)) score += 60;
  // Prefer the tightest candidate: extra unmatched words cost a little.
  score -= Math.min(30, Math.max(0, candidateTokens.length - queryTokens.length) * 3);
  return Math.max(1, Math.round(score));
}

/** One searchable field; weight lets a name outrank a note. Default 1. */
export type ArabicSearchField = string | null | undefined | { text: string; weight?: number };

export type ArabicSearchResult<T> = {
  item: T;
  /** Higher is better; 0 only for the empty-query "all" mode. */
  score: number;
  /** Index of the field that produced the winning score, or -1. */
  fieldIndex: number;
};

export type ArabicSearchOptions = {
  /** Cap the returned list (after ranking). Default: no cap. */
  limit?: number;
  /**
   * Empty query behaviour: "none" (search box: no query, no results)
   * or "all" (filter list: no query, everything, original order).
   * Default "none".
   */
  emptyQuery?: "none" | "all";
};

/**
 * Filter and rank `items` by forgiving Arabic match over the fields
 * `getFields` extracts (e.g. name, guardian name, phone, class).
 * Field weights multiply that field's score, so a name hit beats a
 * passing mention in a note. Ties keep the original order (stable),
 * which keeps server ordering meaningful inside equal scores.
 */
export function searchArabic<T>(
  items: readonly T[],
  query: string,
  getFields: (item: T) => readonly ArabicSearchField[],
  options: ArabicSearchOptions = {},
): ArabicSearchResult<T>[] {
  const limit = options.limit === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.limit);
  if (normalizeArabicSearch(query) === "") {
    if (options.emptyQuery !== "all") return [];
    return items.slice(0, limit).map((item) => ({ item, score: 0, fieldIndex: -1 }));
  }
  const ranked: Array<ArabicSearchResult<T> & { order: number }> = [];
  items.forEach((item, order) => {
    let bestScore = 0;
    let bestField = -1;
    getFields(item).forEach((field, fieldIndex) => {
      if (field === null || field === undefined) return;
      const text = typeof field === "string" ? field : field.text;
      const weight = typeof field === "string" ? 1 : (field.weight ?? 1);
      if (!(weight > 0)) return;
      const score = scoreArabicMatch(query, text) * weight;
      if (score > bestScore) {
        bestScore = score;
        bestField = fieldIndex;
      }
    });
    if (bestScore > 0) ranked.push({ item, score: bestScore, fieldIndex: bestField, order });
  });
  ranked.sort((a, b) => b.score - a.score || a.order - b.order);
  return ranked.slice(0, limit).map(({ item, score, fieldIndex }) => ({ item, score, fieldIndex }));
}
