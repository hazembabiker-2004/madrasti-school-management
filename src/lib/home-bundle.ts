import { queryOptions, type QueryClient } from "@tanstack/react-query";

import type { PortalLinkSummary } from "@/lib/family";
import { fetchPortalLinks } from "@/lib/family-api";
import type { PendingInvitation } from "@/lib/invitations";
import { InvitationConsentUnavailableError, listMyInvitations } from "@/lib/invitations-api";
import {
  LIVE_CACHE_POLICY,
  purgeOtherScopes,
  sameScopePlaceholder,
  scopedQueryKey,
  type CacheScope,
} from "@/lib/live-cache";
import { getOfflineUserId, peekOfflineCache, READ_TTL_MS } from "@/lib/offline";
import type { PermRow } from "@/lib/org";
import {
  fetchBranches,
  fetchDepartments,
  fetchOrgProfile,
  type Branch,
  type Department,
  type OrgProfile,
} from "@/lib/org-api";
import { dailyShortcuts, type MemberRole } from "@/lib/role-nav";

/**
 * Bundled home data (UI/UX wave 2026-12-27).
 *
 * The dashboard and the organization home each used to mount a
 * handful of independent queries that started in waves (shell, then
 * page, then children after ctx) and duplicated each other across
 * shell/page. Each home is now ONE scoped query whose parts run in
 * parallel through the deduplicated raw fetchers, seed the
 * per-domain cache keys on success (so the destination page opens
 * instantly), and report per-part failure honestly instead of
 * blanking the whole home or dressing an error as zero.
 *
 * Isolation: the bundle key carries user+school+branch+role
 * (live-cache CacheScope); placeholder data never crosses that
 * boundary, and mounting a home purges other scopes' bundles.
 * Instant display: the on-device copies paint as placeholder data, so a reopen paints immediately and refreshes
 * in the background — no artificial delay, no invented freshness.
 */

export type BundlePart<T> = { ok: true; data: T } | { ok: false; unavailable: boolean };

async function part<T>(
  run: () => Promise<T>,
  isUnavailable?: (error: unknown) => boolean,
): Promise<BundlePart<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    // Cancellation is not a part failure: the whole bundle went away.
    if (error instanceof Error && error.name === "AbortError") throw error;
    return { ok: false, unavailable: Boolean(isUnavailable?.(error)) };
  }
}

/** Combine settled parts; exported pure for tests. */
export function bundlePart<T>(
  result: PromiseSettledResult<T>,
  isUnavailable?: (error: unknown) => boolean,
): BundlePart<T> {
  if (result.status === "fulfilled") return { ok: true, data: result.value };
  if (result.reason instanceof Error && result.reason.name === "AbortError") throw result.reason;
  return { ok: false, unavailable: Boolean(isUnavailable?.(result.reason)) };
}

/* ------------------------------------------------------------------ */
/* Dashboard home: portal schools + pending invitations, one query     */
/* ------------------------------------------------------------------ */

export type DashboardBundle = {
  portalLinks: BundlePart<PortalLinkSummary[]>;
  invitations: BundlePart<PendingInvitation[]>;
};

export function dashboardBundleOptions(scope: CacheScope) {
  // peekOfflineCache reads the observed signed-in user's copies;
  // seed only when that is exactly this scope's user, so a switch
  // mid-render can never paint the previous account's invitations.
  const ownCopies = getOfflineUserId() === scope.userId;
  const portalSaved = peekOfflineCache<PortalLinkSummary[]>(
    "self",
    "portal-links",
    READ_TTL_MS.identity,
  );
  const invitationsSaved = peekOfflineCache<PendingInvitation[]>(
    "self",
    "my-invitations",
    READ_TTL_MS.identity,
  );
  const seeded: DashboardBundle | undefined =
    ownCopies && portalSaved && invitationsSaved
      ? {
          portalLinks: { ok: true, data: portalSaved.data },
          invitations: { ok: true, data: invitationsSaved.data },
        }
      : undefined;
  return queryOptions({
    queryKey: scopedQueryKey(scope, "dashboard-home"),
    queryFn: async ({ signal, client }): Promise<DashboardBundle> => {
      purgeOtherScopes(client, scope);
      const [portalLinks, invitations] = await Promise.all([
        part(() => fetchPortalLinks(signal)),
        part(
          () => listMyInvitations(signal),
          (error) => error instanceof InvitationConsentUnavailableError,
        ),
      ]);
      if (portalLinks.ok) client.setQueryData(["portal-links"], portalLinks.data);
      if (invitations.ok) client.setQueryData(["my-invitations"], invitations.data);
      return { portalLinks, invitations };
    },
    staleTime: LIVE_CACHE_POLICY.staleTimeMs,
    // Saved copy paints instantly as placeholder (never written to
    // the cache mid-render); same-scope previous data wins over it.
    placeholderData: (previous, previousQuery) =>
      sameScopePlaceholder<DashboardBundle>(scope)(previous, previousQuery) ?? seeded,
  });
}

/* ------------------------------------------------------------------ */
/* Organization home: profile + branches + departments, one query      */
/* ------------------------------------------------------------------ */

export type OrgHomeBundle = {
  profile: BundlePart<OrgProfile>;
  branches: BundlePart<Branch[]> | null;
  departments: BundlePart<Department[]> | null;
};

export function orgHomeBundleOptions(
  scope: CacheScope,
  can: { branches: boolean; departments: boolean },
) {
  const orgId = scope.orgId;
  const ownCopies = getOfflineUserId() === scope.userId;
  const profileSaved = peekOfflineCache<OrgProfile>(
    orgId,
    "dashboard:profile",
    READ_TTL_MS.dashboard,
  );
  const branchesSaved = can.branches
    ? peekOfflineCache<Branch[]>(orgId, "dashboard:branches", READ_TTL_MS.dashboard)
    : undefined;
  const departmentsSaved = can.departments
    ? peekOfflineCache<Department[]>(orgId, "dashboard:departments", READ_TTL_MS.dashboard)
    : undefined;
  const seeded: OrgHomeBundle | undefined =
    ownCopies &&
    profileSaved &&
    (!can.branches || branchesSaved) &&
    (!can.departments || departmentsSaved)
      ? {
          profile: { ok: true, data: profileSaved.data },
          branches: can.branches && branchesSaved ? { ok: true, data: branchesSaved.data } : null,
          departments:
            can.departments && departmentsSaved ? { ok: true, data: departmentsSaved.data } : null,
        }
      : undefined;
  return queryOptions({
    queryKey: scopedQueryKey(
      scope,
      "org-home",
      can.branches ? "b" : "-",
      can.departments ? "d" : "-",
    ),
    queryFn: async ({ signal, client }): Promise<OrgHomeBundle> => {
      purgeOtherScopes(client, scope);
      const [profile, branches, departments] = await Promise.all([
        part(() => fetchOrgProfile(orgId, signal)),
        can.branches ? part(() => fetchBranches(orgId, signal)) : Promise.resolve(null),
        can.departments ? part(() => fetchDepartments(orgId, signal)) : Promise.resolve(null),
      ]);
      if (profile.ok) client.setQueryData(["org", orgId, "profile"], profile.data);
      if (branches?.ok) client.setQueryData(["org", orgId, "branches"], branches.data);
      if (departments?.ok) client.setQueryData(["org", orgId, "departments"], departments.data);
      return { profile, branches, departments };
    },
    staleTime: LIVE_CACHE_POLICY.staleTimeMs,
    placeholderData: (previous, previousQuery) =>
      sameScopePlaceholder<OrgHomeBundle>(scope)(previous, previousQuery) ?? seeded,
  });
}

/* ------------------------------------------------------------------ */
/* Prefetch by role: warm the member's first daily destinations        */
/* ------------------------------------------------------------------ */

/**
 * Which reference queries to warm for each daily shortcut. Only
 * permission-gated shortcuts the member may actually open (from
 * dailyShortcuts), only the first two, only small reference lists —
 * prefetching must never become a second home page of requests.
 */
export function prefetchPlanForRole(
  rows: readonly PermRow[] | null | undefined,
  role?: MemberRole,
): string[] {
  return dailyShortcuts(rows, role)
    .slice(0, 2)
    .map((shortcut) => shortcut.key);
}

type PrefetchLoader = (queryClient: QueryClient, orgId: string) => Promise<void>;

const PREFETCH_LOADERS: Record<string, PrefetchLoader> = {
  attendance: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.sectionsOptions(orgId));
    await queryClient.prefetchQuery(api.subjectsOptions(orgId));
  },
  timetable: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.termsOptions(orgId));
    await queryClient.prefetchQuery(api.sectionsOptions(orgId));
  },
  grades: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.sectionsOptions(orgId));
    await queryClient.prefetchQuery(api.termsOptions(orgId));
  },
  fees: async (queryClient, orgId) => {
    const api = await import("@/lib/finance-api");
    await queryClient.prefetchQuery(api.feeItemsOptions(orgId));
  },
  students: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.studentsOptions(orgId));
  },
  enrollments: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.enrollmentsOptions(orgId));
  },
  notifications: async (queryClient, orgId) => {
    const api = await import("@/lib/notifications-api");
    await queryClient.prefetchQuery(api.unreadNotificationsOptions(orgId));
  },
  users: async (queryClient, orgId) => {
    const api = await import("@/lib/users-api");
    await queryClient.prefetchQuery(api.membersOptions(orgId));
  },
  academics: async (queryClient, orgId) => {
    const api = await import("@/lib/school-api");
    await queryClient.prefetchQuery(api.yearsOptions(orgId));
    await queryClient.prefetchQuery(api.termsOptions(orgId));
  },
  reports: async () => undefined,
};

/**
 * Warm the role's first destinations after the home has painted.
 * Scheduled on idle where the browser offers it (never a fixed
 * artificial delay; the fallback is the next task), deduplicated
 * and freshness-aware through prefetchQuery, and silent on failure:
 * the destination page will fetch for itself and say so honestly.
 */
export function prefetchForRole(
  queryClient: QueryClient,
  orgId: string,
  rows: readonly PermRow[] | null | undefined,
): () => void {
  const plan = prefetchPlanForRole(rows);
  if (!orgId || plan.length === 0) return () => undefined;
  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    void (async () => {
      for (const key of plan) {
        const loader = PREFETCH_LOADERS[key];
        if (!loader || cancelled) continue;
        try {
          await loader(queryClient, orgId);
        } catch {
          // Prefetch is an optimization, never a user-facing error.
        }
      }
    })();
  };
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void) => number })
    .requestIdleCallback;
  if (typeof idle === "function") {
    const handle = idle(run);
    return () => {
      cancelled = true;
      (globalThis as { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback?.(
        handle,
      );
    };
  }
  const timer = setTimeout(run, 0);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
