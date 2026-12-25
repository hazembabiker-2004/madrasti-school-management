// Pure invitation-consent logic (wave324 vuln 4/7/8).
//
// Invitations are never accepted automatically: signing in, restoring a
// session, or setting a password must not join anyone to an organization.
// The invitee sees each pending invitation per organization and accepts
// or rejects it explicitly (see PendingInvitations + invitations-api).
// Creating an invitation also does not create an Auth account and does
// not send e-mail from the browser: invite_member only writes a person +
// an `invited` membership. Until a server-side Auth-invite endpoint with
// a server-only secret exists (docs/invitation-consent-and-delivery.md),
// every surface must say exactly that instead of claiming "sent".

/** Mirrors the 30-day window enforced by the database invitation claim. */
export const INVITATION_TTL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type InvitationState = "pending" | "expired" | "blocked" | "org_inactive";

export type PendingInvitation = {
  membershipId: string;
  organizationId: string;
  organizationName: string;
  organizationNameEn: string | null;
  invitedAt: string;
  expiresAt: string;
  state: InvitationState;
};

/**
 * Honest delivery outcome of creating an invitation today. There is no
 * server Auth-invite endpoint yet, so the browser cannot create the
 * account or send the e-mail, and must never report otherwise.
 */
export type InviteDelivery = {
  membershipId: string;
  authAccount: "not_created_by_app";
  emailDelivery: "not_sent";
};

export function invitationExpiresAt(invitedAt: string): Date | null {
  const invited = Date.parse(invitedAt);
  if (Number.isNaN(invited)) return null;
  return new Date(invited + INVITATION_TTL_DAYS * DAY_MS);
}

export function isInvitationExpired(invitedAt: string, now: Date = new Date()): boolean {
  const expires = invitationExpiresAt(invitedAt);
  // An unparseable timestamp cannot prove the invitation is still valid.
  return expires === null || expires.getTime() <= now.getTime();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const STATES: readonly InvitationState[] = ["pending", "expired", "blocked", "org_inactive"];

/**
 * Parse the list_my_invitations() jsonb payload at the boundary. A shape
 * drift fails closed (null) instead of rendering invented invitations.
 * `blocked` means another membership for the same account already exists
 * in that organization, so accepting would collide; `org_inactive` means
 * the organization is not active. Both must be shown, never skipped
 * silently the way the old bulk accept skipped them.
 */
export function parsePendingInvitations(value: unknown): PendingInvitation[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: PendingInvitation[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const {
      membership_id,
      organization_id,
      organization_name,
      organization_name_en,
      invited_at,
      expires_at,
      state,
    } = item;
    if (
      typeof membership_id !== "string" ||
      typeof organization_id !== "string" ||
      typeof organization_name !== "string" ||
      (organization_name_en !== null && typeof organization_name_en !== "string") ||
      typeof invited_at !== "string" ||
      typeof expires_at !== "string" ||
      typeof state !== "string" ||
      !(STATES as readonly string[]).includes(state)
    )
      return null;
    parsed.push({
      membershipId: membership_id,
      organizationId: organization_id,
      organizationName: organization_name,
      organizationNameEn: organization_name_en,
      invitedAt: invited_at,
      expiresAt: expires_at,
      state: state as InvitationState,
    });
  }
  return parsed;
}

/** Only a pending, unexpired invitation may be accepted or rejected. */
export function canRespondToInvitation(
  invitation: Pick<PendingInvitation, "state" | "invitedAt">,
  now: Date = new Date(),
): boolean {
  return invitation.state === "pending" && !isInvitationExpired(invitation.invitedAt, now);
}

export type ExistingInviteKind =
  | "none"
  | "already_member" // active or suspended membership for this e-mail
  | "invited_valid" // unexpired invitation already waiting
  | "invited_expired" // expired invitation blocks invite_member (MEMBER_EXISTS)
  | "archived_with_account" // former member: a fresh e-mail invite can never claim
  | "archived_without_account"; // safe to invite again

export type ExistingInvite = {
  kind: Exclude<ExistingInviteKind, "none">;
  membershipId: string;
  status: string;
  invitedAt: string;
};

type MemberLikeForInvite = {
  id: string;
  status: string;
  user_id: string | null;
  invite_email: string;
  invited_at: string;
};

/**
 * Classify what already exists for an e-mail before inviting, so the
 * admin gets the real state instead of a bare MEMBER_EXISTS (or worse, a
 * fresh invitation that can never be claimed because a previous
 * membership for the same account already occupies the organization).
 * Priority: a live membership wins over archived history.
 */
export function classifyExistingInvite(
  members: readonly MemberLikeForInvite[],
  email: string,
  now: Date = new Date(),
): ExistingInvite | null {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  const matches = members.filter((m) => m.invite_email.trim().toLowerCase() === target);
  if (matches.length === 0) return null;
  const live = matches.find((m) => m.status !== "archived");
  const chosen = live ?? matches[0];
  if (!chosen) return null;
  const base = { membershipId: chosen.id, status: chosen.status, invitedAt: chosen.invited_at };
  if (chosen.status === "active" || chosen.status === "suspended")
    return { ...base, kind: "already_member" };
  if (chosen.status === "invited")
    return {
      ...base,
      kind: isInvitationExpired(chosen.invited_at, now) ? "invited_expired" : "invited_valid",
    };
  // archived
  return {
    ...base,
    kind: chosen.user_id ? "archived_with_account" : "archived_without_account",
  };
}

/**
 * Whether submitting the invite form may proceed, and how. An expired
 * invitation is re-issued by archiving it first (invite_member refuses a
 * second live invitation for the same e-mail); every other existing
 * state blocks with an explanation instead of failing silently later.
 */
export function inviteSubmitMode(
  existing: ExistingInvite | null,
): "create" | "reissue" | "blocked" {
  if (!existing || existing.kind === "archived_without_account") return "create";
  if (existing.kind === "invited_expired") return "reissue";
  return "blocked";
}
