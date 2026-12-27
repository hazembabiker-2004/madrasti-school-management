// Forgiving Arabic search for the Expo app (wave-uiux audit item 8):
// «احمد» finds «أحمد», «فاطمه» finds «فاطمة». Mirrors the web logic in
// src/lib/ux/arabic-search.ts (which builds on normalizeSearchText in
// src/lib/notifications.ts) without importing across platforms.
//
// Two uses:
// - Client lists (timetable pickers, register, results, invoices):
//   `searchArabic` filters and ranks rows already on the device.
// - Global search: the server matches with raw `ilike`, so the raw
//   query alone never returns «أحمد» for «احمد». `searchQueryVariants`
//   widens the query into the spellings the server might hold; the
//   screen merges the answers and re-ranks them with `searchArabic`,
//   which also drops any widened hit that does not truly match. The
//   server stays the permission authority for every variant.

import { stripBidiControls } from "./logic";

/**
 * Normalise text for forgiving Arabic matching: hamza forms
 * (إ أ آ ٱ → ا, ؤ → و, ئ → ي), teh marbuta (ة → ه), alef maksura
 * (ى → ي), standalone hamza (ء) removed, diacritics/tatweel/bidi
 * controls stripped, Arabic-Indic (٠-٩) and Eastern (۰-۹) digits
 * mapped to Latin digits, punctuation folded to spaces so
 * «أحمد-علي» and «أحمد علي» tokenise identically.
 */
export function normalizeArabicSearch(value: string): string {
  return stripBidiControls(value)
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ء/g, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Token variants for matching: the token itself and, when it carries
 * the definite article, the bare form -- «المدرسة» is found by
 * «مدرسه» and «مدرسة» by «المدرسه». Short tokens keep only
 * themselves so «الى»/«الا» are never mangled.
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
 * Score one candidate text against a query. 0 means "does not
 * match". Every query token must match some candidate token (AND
 * semantics, so «احمد علي» never returns every «علي»), order-free.
 * Whole-text exact and prefix matches outrank token matches, and
 * shorter candidates win ties, so «أحمد» ranks above
 * «أحمد محمد علي» for the query «احمد».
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
 * `getFields` extracts (e.g. name, invoice number, class). Field
 * weights multiply that field's score, so a name hit beats a passing
 * mention in a note. Ties keep the original order (stable), which
 * keeps server/register ordering meaningful inside equal scores.
 * Never mutates its input.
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

/** Whether `candidate` matches `query` forgivingly (empty query matches all). */
export function matchesArabic(query: string, candidate: string): boolean {
  if (normalizeArabicSearch(query) === "") return true;
  return scoreArabicMatch(query, candidate) > 0;
}

/**
 * Spellings of the query worth asking the raw-`ilike` server, so a
 * forgiving query can still reach rows stored with hamza/teh
 * marbuta/alef maksura: the query as typed first, then one
 * substitution at a time (word-initial ا → أ/إ/آ, word-final ه → ة,
 * ي → ى, and the reverse folds). Capped and de-duplicated; a Latin
 * or digit query yields itself only. The caller merges the answers
 * and re-ranks with `searchArabic`, so a widened variant can only
 * add rows that truly match the typed query.
 */
export function searchQueryVariants(query: string, cap = 6): string[] {
  const typed = query.trim().replace(/\s+/g, " ");
  if (typed === "") return [];
  const variants: string[] = [typed];
  const add = (value: string) => {
    if (value !== typed && !variants.includes(value) && variants.length < Math.max(1, cap)) {
      variants.push(value);
    }
  };
  // Word-initial bare alef is where hamza spellings hide: احمد/أحمد,
  // ابراهيم/إبراهيم, امنة/آمنة. One word at a time keeps the fan-out
  // small; the server substring match does the rest.
  const words = typed.split(" ");
  words.forEach((word, index) => {
    if (!word.startsWith("ا") || word.length < 2) return;
    for (const hamza of ["أ", "إ", "آ"]) {
      const next = [...words];
      next[index] = hamza + word.slice(1);
      add(next.join(" "));
    }
  });
  // Teh marbuta and alef maksura, both directions, all words at once:
  // فاطمه/فاطمة, مصطفى/مصطفي.
  // Reverse folds: a query typed WITH hamza must still reach rows
  // stored without it (أحمد typed, احمد stored), and vice versa.
  add(typed.replace(/[إأآٱ]/g, "ا"));
  add(typed.replace(/ؤ/g, "و"));
  add(typed.replace(/ئ/g, "ي"));
  add(typed.replace(/ه(?=\s|$)/g, "ة"));
  add(typed.replace(/ة/g, "ه"));
  add(typed.replace(/ي(?=\s|$)/g, "ى"));
  add(typed.replace(/ى/g, "ي"));
  return variants;
}
