import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useSyncExternalStore } from "react";

import { getOfflineUserId } from "@/lib/offline";
import { pickCurrentOrg } from "@/lib/org";
import { orgName, usePrefs } from "@/lib/prefs";
import type { Ctx } from "@/lib/session";

/** Split a name into user-perceived characters, capped for weak phones. */
export function mosaicTiles(name: string, cap = 32): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  let parts: string[];
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    parts = Array.from(
      new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed),
      (s) => s.segment,
    );
  } else {
    parts = Array.from(trimmed);
  }
  if (parts.length <= cap) return parts;
  return [...parts.slice(0, cap - 1), "…"];
}

/**
 * The current organization's display name if the session context is
 * already known (online or from the offline cache), else null. Reads the
 * query cache only — never triggers a fetch — so every loading surface
 * can greet by name without adding a request, and before sign-in (when
 * no organization may be shown) it honestly returns null.
 */
export function useKnownOrgName(): string | null {
  const queryClient = useContext(QueryClientContext);
  const lang = usePrefs((s) => s.lang);
  const read = (): string | null => {
    const ctx = queryClient?.getQueryData<Ctx>(["ctx"]);
    // Never greet with a previous session's organization: the cached
    // context must belong to the currently observed auth identity.
    if (!ctx || ctx.memberships.length === 0 || ctx.user_id !== getOfflineUserId()) return null;
    const storedId =
      typeof localStorage === "undefined" ? null : localStorage.getItem("madrasti.org");
    const membership = pickCurrentOrg(ctx.memberships, storedId);
    return membership ? orgName(membership, lang) : null;
  };
  return useSyncExternalStore(
    (notify) => queryClient?.getQueryCache().subscribe(notify) ?? (() => undefined),
    read,
    () => null,
  );
}
