import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { parsePendingInvitations, type PendingInvitation } from "@/lib/invitations";
import { unwrap } from "@/lib/session";

/**
 * Explicit per-organization invitation consent (wave324 vuln 7/8).
 *
 * Server contract (documented in docs/invitation-consent-and-delivery.md;
 * the SQL belongs to the database wave, this client fails closed until
 * it lands):
 * - list_my_invitations() -> jsonb array of the caller's pending
 *   invitations (confirmed e-mail only), each with state
 *   pending|expired|blocked|org_inactive.
 * - respond_to_invitation(_membership uuid, _accept boolean) -> text
 *   'active' | 'archived'; raises INVITATION_EXPIRED /
 *   INVITATION_MEMBERSHIP_EXISTS / INVITATION_ORG_INACTIVE /
 *   EMAIL_NOT_CONFIRMED instead of silently skipping.
 *
 * There is deliberately NO fallback to the old bulk accept_invitations():
 * if the consent RPCs are not deployed yet, the UI says so honestly and
 * nothing is joined automatically.
 */
export class InvitationConsentUnavailableError extends Error {
  constructor() {
    super("INVITATION_CONSENT_UNAVAILABLE");
    this.name = "InvitationConsentUnavailableError";
  }
}

/** PostgREST "function not found in schema cache" / undefined function. */
export function isMissingRpcError(error: unknown): boolean {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  if (e.code === "PGRST202" || e.code === "42883") return true;
  return (
    typeof e.message === "string" &&
    /could not find the function|function .* does not exist/i.test(e.message)
  );
}

// The consent RPCs are not in the generated Database types until the SQL
// wave lands and types are regenerated; this narrow boundary keeps the
// call shape honest without pretending the functions already exist.
type ConsentRpc = (
  name: "list_my_invitations" | "respond_to_invitation",
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;

const consentRpc: ConsentRpc = async (name, args) => {
  const result = await supabase.rpc(name as never, args as never);
  return { data: result.data, error: result.error };
};

export async function listMyInvitations(): Promise<PendingInvitation[]> {
  const result = await consentRpc("list_my_invitations");
  if (result.error) {
    if (isMissingRpcError(result.error)) throw new InvitationConsentUnavailableError();
    throw result.error;
  }
  const parsed = parsePendingInvitations(result.data);
  if (!parsed) throw new Error("list_my_invitations returned an unexpected shape");
  return parsed;
}

export const pendingInvitationsOptions = queryOptions({
  queryKey: ["my-invitations"],
  queryFn: listMyInvitations,
  staleTime: 30_000,
  // A missing consent RPC is a deployment state, not a transient error:
  // retrying cannot fix it and would only delay the honest message.
  retry: (failureCount, error) =>
    !(error instanceof InvitationConsentUnavailableError) && failureCount < 2,
});

export async function respondToInvitation(
  membershipId: string,
  accept: boolean,
): Promise<"active" | "archived"> {
  const result = await consentRpc("respond_to_invitation", {
    _membership: membershipId,
    _accept: accept,
  });
  if (result.error) {
    if (isMissingRpcError(result.error)) throw new InvitationConsentUnavailableError();
    throw result.error;
  }
  const status = unwrap(result) as string;
  if (status !== "active" && status !== "archived")
    throw new Error("respond_to_invitation returned an unexpected shape");
  return status;
}
