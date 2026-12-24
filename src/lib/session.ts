import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { sessionIdentityTracker } from "@/lib/auth-flow";

export type Membership = {
  membership_id: string;
  organization_id: string;
  name: string;
  name_en: string | null;
  slug: string;
  status: string;
  locale: string;
};

export type Ctx = {
  user_id: string;
  account: {
    email: string | null;
    display_name: string | null;
    preferred_locale: string;
    status: string;
  } | null;
  platform_permissions: string[];
  needs_setup: boolean;
  memberships: Membership[];
};

/** Throws the backend error, otherwise returns the rows. */
export function unwrap<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

export const ctxOptions = queryOptions({
  queryKey: ["ctx"],
  queryFn: async () => unwrap(await supabase.rpc("my_context")) as unknown as Ctx,
  staleTime: 60_000,
});

export function useCtx() {
  return useQuery(ctxOptions);
}

/** What the signed-in person may do in one organization. The database enforces the same rules. */
export function useOrgPerms(orgId: string) {
  const q = useQuery({
    queryKey: ["perms", orgId],
    queryFn: async () => unwrap(await supabase.rpc("my_permissions", { _org: orgId })),
    staleTime: 60_000,
  });
  const rows = q.data ?? [];
  return {
    loading: q.isLoading,
    error: q.isError,
    rows,
    /** Holds the permission somewhere in the organization (any branch). */
    can: (key: string) => rows.some((r) => r.permission_key === key),
    /** Holds the permission for the whole organization. */
    canAll: (key: string) => rows.some((r) => r.permission_key === key && r.org_wide),
    /** Holds the permission for this branch. */
    canIn: (key: string, branchId: string) =>
      rows.some(
        (r) =>
          r.permission_key === key &&
          !r.denied_branch_ids?.includes(branchId) &&
          (r.org_wide || r.branch_ids.includes(branchId)),
      ),
  };
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    // Record signed-out now: RequireAuth may unmount during navigation,
    // and the next sign-in must compare against a known identity.
    sessionIdentityTracker.record(null);
    await supabase.auth.signOut();
    await navigate({ to: "/login", replace: true });
  };
}

export const PAGE_SIZE = 20;

/** Shared URL state for lists: page number and search text. */
export function listSearch(s: Record<string, unknown>): {
  page?: number;
  q?: string;
  status?: string;
} {
  const page = Number(s["page"]);
  const q = s["q"];
  const status = s["status"];
  return {
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    ...(typeof q === "string" && q.trim() ? { q: q.slice(0, 80) } : {}),
    ...(typeof status === "string" && /^[a-z_]{2,20}$/.test(status) ? { status } : {}),
  };
}

/** Escapes text typed by people before it is used in a search filter. */
export function likeTerm(q: string): string {
  return `%${q.replace(/[%_\\,()]/g, " ").trim()}%`;
}
