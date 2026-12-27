import type { SearchHit } from "@/lib/notifications";
import { searchArabic } from "@/lib/ux/arabic-search";

/**
 * Client re-ranking of global-search hits (UX wave): the server RPC
 * still matches literally (raw ilike), so «احمد» may not return
 * «أحمد» from the server at all — the dialog says so plainly. What
 * the client can honestly do is re-rank what came back (plus the
 * locally matched pages) with forgiving Arabic matching, and keep
 * every server hit visible after the ranked ones instead of dropping
 * a literal match the forgiving scorer scored zero.
 */
export function rerankSearchHits(hits: readonly SearchHit[], query: string): SearchHit[] {
  const ranked = searchArabic(
    hits,
    query,
    (hit) => [{ text: hit.title, weight: 2 }, hit.subtitle],
    { emptyQuery: "all" },
  ).map((result) => result.item);
  const rankedSet = new Set(ranked);
  return [...ranked, ...hits.filter((hit) => !rankedSet.has(hit))];
}
