import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import {
  parseCreatedFamilyInvite,
  parseFamilyAdminRows,
  parsePortalLinks,
  parsePortalPage,
  parseRedeemOutcome,
  type CreatedFamilyInvite,
  type FamilyAdminRow,
  type FamilyHome,
  type PortalLinkKind,
  type PortalLinkSummary,
  type RedeemOutcome,
} from "@/lib/family";
import { isMissingRpcError } from "@/lib/invitations-api";
import { dedupeRequest } from "@/lib/live-cache";
import { getOfflineUserId, offlineReadSelf, READ_TTL_MS } from "@/lib/offline";

// Client half of the portal contract (see family.ts; migration
// 20261226200000_family_portal_links, the same RPCs the Expo slice
// calls — no family_* names exist server-side). Until the
// migration is applied live every call here fails as
// FamilyUnavailableError and the interface says so honestly --
// there is deliberately NO fallback that writes memberships or
// links from the browser, and no invented family data. The RPCs
// are in the generated Database types, so calls stay typed.

export class FamilyUnavailableError extends Error {
  constructor() {
    super("FAMILY_UNAVAILABLE");
    this.name = "FamilyUnavailableError";
  }
}

export function isFamilyUnavailable(error: unknown): boolean {
  return error instanceof FamilyUnavailableError;
}

/** The signed-in account's e-mail is not confirmed yet. */
export class FamilyEmailNotConfirmedError extends Error {
  constructor() {
    super("EMAIL_NOT_CONFIRMED");
    this.name = "FamilyEmailNotConfirmedError";
  }
}

function throwIfError(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (isMissingRpcError(error)) throw new FamilyUnavailableError();
  if (typeof error.message === "string" && error.message.includes("EMAIL_NOT_CONFIRMED"))
    throw new FamilyEmailNotConfirmedError();
  throw error;
}

/**
 * Schools this account is portal-linked to (active or suspended).
 * Raw fetcher shared by the shell, the dashboard bundle and the
 * family routes: deduplicated in flight under the signed-in user,
 * cancellable by the caller, and cached on-device under that user
 * (school names and link kind only — the same class of data as the
 * cached memberships in ctx; purged on sign-out/user change). A
 * missing RPC is a backend refusal and is never masked by the copy.
 */
export function fetchPortalLinks(signal?: AbortSignal): Promise<PortalLinkSummary[]> {
  const userId = getOfflineUserId();
  return dedupeRequest(
    userId ? `${userId}/self/portal-links` : null,
    (sharedSignal) =>
      offlineReadSelf(
        "portal-links",
        READ_TTL_MS.identity,
        async (): Promise<PortalLinkSummary[]> => {
          const call = supabase.rpc("my_portal_links");
          const result = await (typeof call.abortSignal === "function"
            ? call.abortSignal(sharedSignal)
            : call);
          throwIfError(result.error);
          const parsed = parsePortalLinks(result.data);
          if (!parsed) throw new Error("my_portal_links returned an unexpected shape");
          return parsed;
        },
        undefined,
        sharedSignal,
      ),
    signal,
  );
}

export function portalLinksOptions() {
  return queryOptions({
    queryKey: ["portal-links"],
    queryFn: ({ signal }) => fetchPortalLinks(signal),
    staleTime: 30_000,
    // A missing portal RPC is a deployment state, not a transient
    // error: retrying cannot fix it and delays the honest message.
    retry: (failureCount, error) => !isFamilyUnavailable(error) && failureCount < 2,
  });
}

/**
 * One school's family page. Null is the server's honest no-link
 * answer (organization: null), not an error.
 */
export function familyHomeOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "family", "home"],
    queryFn: async (): Promise<FamilyHome | null> => {
      const result = await supabase.rpc("my_portal_page", { _org: orgId });
      throwIfError(result.error);
      const data = result.data as { organization?: unknown } | null;
      if (data && data.organization === null) return null;
      const parsed = parsePortalPage(result.data, orgId);
      if (!parsed) throw new Error("my_portal_page returned an unexpected shape");
      return parsed;
    },
    enabled: Boolean(orgId),
    staleTime: 30_000,
    retry: (failureCount, error) => !isFamilyUnavailable(error) && failureCount < 2,
  });
}

/**
 * Redeem a one-time portal code with the signed-in, e-mail-
 * confirmed account. The outcome is the server's: invalid covers
 * expired/revoked/consumed alike, with no state oracle. The code
 * is never stored or logged here.
 */
export async function redeemPortalInvite(code: string): Promise<RedeemOutcome> {
  const result = await supabase.rpc("redeem_portal_link_invitation", { _code: code });
  throwIfError(result.error);
  const parsed = parseRedeemOutcome(result.data);
  if (!parsed) throw new Error("redeem_portal_link_invitation returned an unexpected shape");
  return parsed;
}

// ---------------------------------------------------------------- school admin

export async function createFamilyInvite(input: {
  orgId: string;
  kind: PortalLinkKind;
  studentId: string | null;
  guardianId: string | null;
  expiresHours: number;
}): Promise<CreatedFamilyInvite> {
  const result = await supabase.rpc("create_portal_link_invitation", {
    _org: input.orgId,
    _link_kind: input.kind,
    ...(input.studentId ? { _student_id: input.studentId } : {}),
    ...(input.guardianId ? { _guardian_id: input.guardianId } : {}),
    _expires_in_hours: input.expiresHours,
  });
  throwIfError(result.error);
  const parsed = parseCreatedFamilyInvite(result.data);
  if (!parsed) throw new Error("create_portal_link_invitation returned an unexpected shape");
  return parsed;
}

export function familyAdminLinksOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "family", "admin-links"],
    queryFn: async (): Promise<FamilyAdminRow[]> => {
      const result = await supabase.rpc("list_portal_account_links", { _org: orgId });
      throwIfError(result.error);
      const parsed = parseFamilyAdminRows(result.data);
      if (!parsed) throw new Error("list_portal_account_links returned an unexpected shape");
      return parsed;
    },
    enabled: Boolean(orgId),
    staleTime: 15_000,
    retry: (failureCount, error) => !isFamilyUnavailable(error) && failureCount < 2,
  });
}

export async function revokeFamilyInvite(invitationId: string): Promise<void> {
  const result = await supabase.rpc("revoke_portal_link_invitation", {
    _invitation: invitationId,
  });
  throwIfError(result.error);
}

/** Suspend, reactivate, or revoke (unlink for good; terminal). */
export async function setFamilyLinkStatus(
  linkId: string,
  status: "active" | "suspended" | "revoked",
): Promise<void> {
  const result = await supabase.rpc("set_portal_account_link_status", {
    _link: linkId,
    _status: status,
  });
  throwIfError(result.error);
}

/** Signed-in account e-mail for the invite page, or null. */
export async function currentAccountEmail(): Promise<string | null> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  return data.session?.user?.email ?? null;
}

/** Leave the current account so the invite can be accepted as another. */
export async function signOutForInvite(): Promise<void> {
  await supabase.auth.signOut({ scope: "local" });
}
