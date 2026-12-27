// Family data layer: the portal contract from family.ts
// (my_portal_links / my_portal_page / redeem_portal_link_invitation,
// migration 20261226200000) over the one canonical Supabase client,
// with the same offline discipline as api.ts — reads cached per
// user+organization (a child's register is never served to another
// account or under another school), stale only on transport
// failure, server answers never masked by cache.
//
// A portal link grants no membership, so discovery starts from
// my_portal_links, not from the membership context: a guardian with
// no staff membership still reaches «أبنائي».
//
// Until the server contract is deployed, the missing-function
// answer becomes FamilyUnavailableError and the screens render the
// honest "does not reach your account yet" state. Nothing here
// invents a child, a score or a balance.

import {
  FamilyUnavailableError,
  isMissingFamilyRpc,
  parseFamilyPage,
  parseInvitations,
  parsePortalLinks,
  parseRedeemOutcome,
  type FamilyInvitation,
  type FamilyPage,
  type PortalLink,
  type RedeemOutcome,
} from "./family";
import { NO_ORG, type OfflineScope } from "./offline-core";
import type { InstantPaint } from "./api";
import { cachedRead, getOfflineScope } from "./offline-store";
import { supabase } from "./supabase";

const DAY_MS = 24 * 60 * 60 * 1000;
// Family registers share the two-day reference bound of the staff
// reads in api.ts; the link list itself is identity-shaped (which
// schools this account may see) and gets the one-day bound.
const FAMILY_PAGE_TTL_MS = 2 * DAY_MS;
const PORTAL_LINKS_TTL_MS = DAY_MS;

type RpcResult = { data: unknown; error: unknown };
type RpcCall = (
  name: string,
  args?: Record<string, unknown>,
) => { abortSignal: (signal: AbortSignal) => Promise<RpcResult> };

// The portal RPCs join the generated Database types when the server
// migration's types are regenerated; until then this one cast at
// the boundary keeps the call typed everywhere else (same pattern
// as api.ts). Resolved per call, never at module load, so importing
// a screen can never fail on client shape.
function rpc(name: string, args?: Record<string, unknown>) {
  const call = supabase.rpc as unknown as RpcCall | undefined;
  if (typeof call !== "function") throw new FamilyUnavailableError();
  return call.call(supabase, name, args);
}

async function callFamilyRpc(
  name: string,
  args: Record<string, unknown> | undefined,
  signal: AbortSignal,
): Promise<unknown> {
  const result = await rpc(name, args).abortSignal(signal);
  if (result.error) {
    if (isMissingFamilyRpc(result.error)) throw new FamilyUnavailableError();
    throw result.error;
  }
  return result.data;
}

function userScope(orgId: string): OfflineScope | null {
  const scope = getOfflineScope();
  return scope ? { userId: scope.userId, orgId } : null;
}

/** The schools this account is portal-linked to (active links). */
export async function fetchPortalLinks(
  onCached?: InstantPaint<PortalLink[]>,
): Promise<PortalLink[]> {
  return cachedRead({
    scope: userScope(NO_ORG),
    name: "portal-links",
    onCached: onCached ? (meta) => onCached(meta.data) : undefined,
    ttlMs: PORTAL_LINKS_TTL_MS,
    load: async (signal) =>
      parsePortalLinks(await callFamilyRpc("my_portal_links", undefined, signal)),
  });
}

/** One school's family page: children/self, sections, notifications. */
export async function fetchFamilyPage(
  orgId: string,
  onCached?: InstantPaint<FamilyPage | null>,
): Promise<FamilyPage | null> {
  return cachedRead({
    scope: userScope(orgId),
    name: "family-page",
    onCached: onCached ? (meta) => onCached(meta.data) : undefined,
    ttlMs: FAMILY_PAGE_TTL_MS,
    load: async (signal) => {
      const data = await callFamilyRpc("my_portal_page", { _org: orgId }, signal);
      // Null organization = no live link (the server answers an
      // invented org the same way): the honest no-link state.
      return parseFamilyPage(data, orgId);
    },
    // A cached page for another organization is removed, never served.
    validate: (page) => page === null || page.organizationId === orgId,
  });
}

export type FamilyDiscovery = {
  links: PortalLink[];
  /** Distinct linked organizations, in link order. */
  organizations: { organizationId: string; name: string; nameEn: string | null }[];
  page: FamilyPage | null;
};

/**
 * Discover the family page: linked schools first, then the chosen
 * school's page (the first linked school by default). No links is
 * the honest no-link state, with the invitation path offered.
 */
export async function fetchFamilyDiscovery(
  preferredOrgId?: string | null,
  onCached?: InstantPaint<FamilyDiscovery>,
): Promise<FamilyDiscovery> {
  // Instant paint only once BOTH cached pieces are in hand, composed
  // exactly as the fresh result is; a half-known family page (links
  // without the page, or the reverse) is never painted.
  let cachedLinks: PortalLink[] | null = null;
  let cachedPage: FamilyPage | null | undefined;
  let cachedOrgId: string | null = null;
  const maybePaint = () => {
    if (!onCached || cachedLinks === null || cachedPage === undefined) return;
    const organizations: FamilyDiscovery["organizations"] = [];
    for (const link of cachedLinks) {
      if (!organizations.some((org) => org.organizationId === link.organizationId)) {
        organizations.push({
          organizationId: link.organizationId,
          name: link.organizationName,
          nameEn: link.organizationNameEn,
        });
      }
    }
    const chosen =
      organizations.find((org) => org.organizationId === preferredOrgId) ?? organizations[0];
    if ((chosen?.organizationId ?? null) !== cachedOrgId) return;
    onCached({ links: cachedLinks, organizations, page: cachedPage });
  };
  const links = (
    await fetchPortalLinks((cached) => {
      cachedLinks = cached.filter((link) => link.status === "active");
      maybePaint();
    })
  ).filter((link) => link.status === "active");
  const organizations: FamilyDiscovery["organizations"] = [];
  for (const link of links) {
    if (!organizations.some((org) => org.organizationId === link.organizationId)) {
      organizations.push({
        organizationId: link.organizationId,
        name: link.organizationName,
        nameEn: link.organizationNameEn,
      });
    }
  }
  const chosen =
    organizations.find((org) => org.organizationId === preferredOrgId) ?? organizations[0];
  const page = chosen
    ? await fetchFamilyPage(chosen.organizationId, (cached) => {
        cachedPage = cached;
        cachedOrgId = chosen.organizationId;
        maybePaint();
      })
    : null;
  return { links, organizations, page };
}

/**
 * Redeem a one-time portal invitation code: the explicit accept
 * that links this account to the school and its child/student
 * record automatically. Never queued offline and the code is never
 * stored or logged — consent either reaches the server now or the
 * screen says it did not and offers retry.
 */
export async function redeemPortalCode(code: string): Promise<RedeemOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const data = await callFamilyRpc(
      "redeem_portal_link_invitation",
      { _code: code },
      controller.signal,
    );
    return parseRedeemOutcome(data);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pending organization invitations for the signed-in, email-confirmed
 * account (existing consent contract). Never cached: consent state
 * must be the server's current truth, and offline this fails honestly
 * instead of offering a stale accept button.
 */
export async function fetchMyInvitations(): Promise<FamilyInvitation[]> {
  const result = await supabase.rpc("list_my_invitations");
  if (result.error) throw result.error;
  return parseInvitations(result.data);
}

/**
 * Explicit accept/reject of one membership invitation. Accepting
 * links the account to the organization; the family types no code.
 * Never queued offline, for the same consent reason as redeeming.
 */
export async function respondToInvitation(
  membershipId: string,
  accept: boolean,
): Promise<"active" | "archived"> {
  const result = await supabase.rpc("respond_to_invitation", {
    _membership: membershipId,
    _accept: accept,
  });
  if (result.error) throw result.error;
  return result.data === "active" ? "active" : "archived";
}
