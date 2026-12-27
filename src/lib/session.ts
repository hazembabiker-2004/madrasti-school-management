import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { sessionIdentityTracker } from "@/lib/auth-flow";
import { clearAuthStorage, clearStoredOrganization, signOutFailSafe } from "@/lib/device-security";
import {
  clearOfflineData,
  offlineRead,
  offlineReadSelf,
  peekOfflineCache,
  READ_TTL_MS,
} from "@/lib/offline";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseMembership(value: unknown): Membership | null {
  if (!isRecord(value)) return null;
  const { membership_id, organization_id, name, name_en, slug, status, locale } = value;
  if (
    typeof membership_id !== "string" ||
    typeof organization_id !== "string" ||
    typeof name !== "string" ||
    (name_en !== null && typeof name_en !== "string") ||
    typeof slug !== "string" ||
    typeof status !== "string" ||
    typeof locale !== "string"
  )
    return null;
  return { membership_id, organization_id, name, name_en, slug, status, locale };
}

/**
 * my_context returns jsonb, so the generated type is Json, not Ctx. Parse it
 * at the boundary instead of casting: a shape drift fails closed (null /
 * thrown query error) rather than rendering with invented fields.
 */
export function parseCtx(value: unknown): Ctx | null {
  if (!isRecord(value)) return null;
  const { user_id, account, platform_permissions, needs_setup, memberships } = value;
  if (
    typeof user_id !== "string" ||
    !isStringArray(platform_permissions) ||
    typeof needs_setup !== "boolean" ||
    !Array.isArray(memberships)
  )
    return null;
  const parsedMemberships = memberships.map(parseMembership);
  if (parsedMemberships.some((membership) => membership === null)) return null;
  let parsedAccount: Ctx["account"] = null;
  if (account !== null) {
    if (!isRecord(account)) return null;
    const { email, display_name, preferred_locale, status } = account;
    if (
      (email !== null && typeof email !== "string") ||
      (display_name !== null && typeof display_name !== "string") ||
      typeof preferred_locale !== "string" ||
      typeof status !== "string"
    )
      return null;
    parsedAccount = { email, display_name, preferred_locale, status };
  }
  return {
    user_id,
    account: parsedAccount,
    platform_permissions,
    needs_setup,
    memberships: parsedMemberships.filter(
      (membership): membership is Membership => membership !== null,
    ),
  };
}

export const ctxOptions = queryOptions({
  queryKey: ["ctx"],
  // Offline shell: memberships/account are cached on-device (keyed by
  // user, purged on sign-out/user change) so the app can reopen its
  // organization screens on a dropped connection. Platform
  // permissions are stripped from the cached copy — platform surfaces
  // stay online-only — and no session material is ever stored. The
  // database remains the authority for every action.
  queryFn: (): Promise<Ctx> =>
    offlineReadSelf(
      "ctx",
      READ_TTL_MS.identity,
      async (): Promise<Ctx> => {
        const ctx = parseCtx(unwrap(await supabase.rpc("my_context")));
        if (!ctx) throw new Error("my_context returned an unexpected shape");
        return ctx;
      },
      (ctx) => ({
        ...ctx,
        platform_permissions: [],
        account: ctx.account ? { ...ctx.account, email: null } : null,
      }),
    ),
  staleTime: 60_000,
});

export function useCtx() {
  // Instant shell from the on-device copy while the real context
  // refreshes in the background. The saved copy is sanitized
  // (platform permissions and e-mail stripped), so it is seeded as
  // already stale: it may paint, never satisfy freshness.
  const saved = peekOfflineCache<Ctx>("self", "ctx", READ_TTL_MS.identity);
  return useQuery({
    ...ctxOptions,
    ...(saved
      ? // placeholder, not initialData: painting the saved copy
        // must not write the cache (and wake subscribers) mid-render.
        { placeholderData: saved.data }
      : {}),
  });
}

type PermRowLike = {
  permission_key: string;
  org_wide: boolean;
  branch_ids: string[];
  denied_branch_ids: string[];
};

/** What the signed-in person may do in one organization. The database enforces the same rules. */
export function useOrgPerms(orgId: string) {
  const saved = orgId
    ? peekOfflineCache<PermRowLike[]>(orgId, "perms", READ_TTL_MS.identity)
    : undefined;
  const q = useQuery({
    queryKey: ["perms", orgId],
    // No organization yet (shell before ctx, portal-only account):
    // my_permissions('') is a uuid-cast refusal on the server, paid
    // on every cold open before this gate existed. Fail closed with
    // no rows and no request instead.
    enabled: Boolean(orgId),
    ...(saved
      ? // placeholder, not initialData: painting the saved copy
        // must not write the cache (and wake subscribers) mid-render.
        { placeholderData: saved.data }
      : {}),
    // Cached (user+org keyed) so field screens stay usable offline;
    // UI gating only — every RPC re-checks permissions server-side,
    // and a revoked permission surfaces as a visible sync conflict.
    queryFn: () =>
      offlineRead(orgId, "perms", READ_TTL_MS.identity, async () =>
        unwrap(await supabase.rpc("my_permissions", { _org: orgId })),
      ),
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
    await signOutFailSafe({
      clearLocalState: async () => {
        await queryClient.cancelQueries();
        queryClient.clear();
        // Sign-out purges the on-device read cache and write queue in
        // full, including any not-yet-synced attendance (the sync
        // indicator shows pending work before this point) and forgets
        // the remembered organization. Auth bytes are swept after the
        // sign-out calls below: clearing them first could hide the
        // session from the global call that revokes it server-side.
        await clearOfflineData();
        clearStoredOrganization();
        // Record signed-out now: RequireAuth may unmount during
        // navigation, and the next sign-in must compare against a
        // known identity.
        sessionIdentityTracker.record(null);
      },
      signOutGlobal: () => supabase.auth.signOut(),
      // Offline/global failure must not keep this device signed in:
      // Supabase keeps the session on a failed global sign-out, so
      // fall back to dropping it locally (device-security.ts).
      signOutLocal: () => supabase.auth.signOut({ scope: "local" }),
      navigateToLogin: async () => {
        // Both storages, whatever the network calls managed: no auth
        // bytes or org choice survive for the next person here.
        clearAuthStorage();
        clearStoredOrganization();
        try {
          await navigate({ to: "/login", replace: true });
        } catch {
          // Router navigation itself failed: a hard navigation still
          // ends the visible session on this device.
          if (typeof window !== "undefined") window.location.assign("/login");
        }
      },
    });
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

/**
 * Escapes text typed by people before it is used in a PostgREST
 * ilike filter (pentest5). Postgres LIKE wildcards in the typed text
 * (`%`, `_`, and the escape `\` itself) are backslash-escaped so they
 * match literally — an identifier containing `_` stays searchable.
 * PostgREST additionally treats `*` as a `%` wildcard alias, and
 * there is no reliable literal-star escape through its parser, so
 * `*` (like the filter-syntax `,()`) becomes a space. A query with
 * nothing searchable left (e.g. a bare `*`) must not degrade into
 * `%%` match-everything: it matches a noncharacter that cannot occur
 * in the searched columns, i.e. nothing.
 */
export function likeTerm(q: string): string {
  const cleaned = q
    .replace(/[%_\\]/g, "\\$&")
    .replace(/[,()*]/g, " ")
    .trim();
  return cleaned ? `%${cleaned}%` : "%\uFFFE%";
}
