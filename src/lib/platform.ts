// Pure platform-admin logic. The database (RLS + RPC guards) is the real
// authority; these helpers only decide what the interface shows and validate
// forms before they reach the RPCs whose signatures live in the SQL.

import { searchArabic } from "@/lib/ux/arabic-search";

export const PLATFORM_PERMS = {
  view: "platform.organizations.view",
  manage: "platform.organizations.manage",
  subscriptions: "platform.subscriptions.manage",
} as const;

export type PlatformPerm = (typeof PLATFORM_PERMS)[keyof typeof PLATFORM_PERMS];

export function hasPlatformPerm(
  permissions: readonly string[] | null | undefined,
  perm: PlatformPerm,
): boolean {
  return Boolean(permissions?.includes(perm));
}

/** Any platform permission at all — used to reveal the platform nav group. */
export function isPlatformUser(permissions: readonly string[] | null | undefined): boolean {
  return Object.values(PLATFORM_PERMS).some((p) => hasPlatformPerm(permissions, p));
}

export const ORG_STATUSES = ["active", "suspended", "archived"] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "expired",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Statuses platform_assign_subscription accepts. */
export const ASSIGNABLE_SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due"] as const;

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

export function orgStatusVariant(status: string): BadgeVariant {
  if (status === "active") return "default";
  if (status === "suspended") return "destructive";
  return "secondary";
}

export function subscriptionStatusVariant(status: string): BadgeVariant {
  if (status === "active") return "default";
  if (status === "trialing") return "outline";
  if (status === "past_due") return "destructive";
  return "secondary";
}

// Mirrors the organizations.slug check: ^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

/** Mirrors the reserved-slug guard in create_organization (phase 06). */
export const RESERVED_SLUGS = [
  "admin",
  "api",
  "app",
  "auth",
  "dashboard",
  "login",
  "logout",
  "org",
  "platform",
  "public",
  "register",
  "settings",
  "setup",
  "support",
  "www",
] as const;

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

/** Bidi controls/marks can visually reorder a stored organization or
 * owner name (Trojan-Source style spoofing in lists/exports). Strip
 * them on the platform write path, as other name paths must; legacy
 * rows still need a DB-side cleanup to be fully closed. */
const BIDI_CONTROLS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export function stripBidiControls(value: string): string {
  return value.replace(BIDI_CONTROLS, "");
}

export type CreateOrgInput = {
  name: string;
  nameEn: string;
  slug: string;
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  ownerName: string;
  ownerEmail: string;
  planId: string;
  periodMonths: number;
};

export type CreateOrgErrors = Partial<Record<keyof CreateOrgInput, string>>;

/** Error values are translation keys under platform.validation.* */
export function validateCreateOrg(input: CreateOrgInput): CreateOrgErrors {
  const errors: CreateOrgErrors = {};
  const name = stripBidiControls(input.name).trim();
  if (name.length < 2 || name.length > 120) errors.name = "name";
  if (stripBidiControls(input.nameEn).trim().length > 120) errors.nameEn = "tooLong";
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug) || (RESERVED_SLUGS as readonly string[]).includes(slug))
    errors.slug = "slug";
  if (!/^[A-Za-z]{2}$/.test(input.country.trim())) errors.country = "country";
  if (!/^[A-Za-z]{3}$/.test(input.currency.trim())) errors.currency = "currency";
  if (input.locale !== "ar" && input.locale !== "en") errors.locale = "locale";
  if (!input.timezone.trim()) errors.timezone = "required";
  const ownerName = stripBidiControls(input.ownerName).trim();
  if (ownerName.length < 2 || ownerName.length > 120) errors.ownerName = "name";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.ownerEmail.trim())) errors.ownerEmail = "email";
  if (!input.planId) errors.planId = "plan";
  if (!Number.isInteger(input.periodMonths) || input.periodMonths < 1 || input.periodMonths > 60)
    errors.periodMonths = "period";
  return errors;
}

export type AssignSubscriptionInput = {
  planId: string;
  status: string;
  periodEnd: string;
  maxBranches: string;
  maxUsers: string;
};

export type AssignSubscriptionErrors = Partial<Record<keyof AssignSubscriptionInput, string>>;

/** Caps mirrored by the assign form and enforced in SQL (phase 06). */
export const MAX_ASSIGN_PERIOD_YEARS = 5;
export const MAX_OVERRIDE_LIMIT = 100_000;

export function validateAssignSubscription(
  input: AssignSubscriptionInput,
  today = new Date(),
): AssignSubscriptionErrors {
  const errors: AssignSubscriptionErrors = {};
  if (!input.planId) errors.planId = "plan";
  if (!(ASSIGNABLE_SUBSCRIPTION_STATUSES as readonly string[]).includes(input.status))
    errors.status = "status";
  const end = new Date(`${input.periodEnd}T00:00:00`);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const maxEnd = new Date(
    startOfToday.getFullYear() + MAX_ASSIGN_PERIOD_YEARS,
    startOfToday.getMonth(),
    startOfToday.getDate(),
  );
  if (!input.periodEnd || Number.isNaN(end.getTime()) || end < startOfToday)
    errors.periodEnd = "periodEnd";
  else if (end > maxEnd) errors.periodEnd = "periodEndTooFar";
  for (const key of ["maxBranches", "maxUsers"] as const) {
    const raw = input[key].trim();
    if (!raw) continue;
    if (!/^\d+$/.test(raw) || Number(raw) < 1) errors[key] = "positiveInt";
    else if (Number(raw) > MAX_OVERRIDE_LIMIT) errors[key] = "overrideTooLarge";
  }
  return errors;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route params that are not UUIDs can never match an organization row. */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export type OrgListItem = {
  id: string;
  name: string;
  name_en: string | null;
  slug: string;
  status: string;
  contact_email: string | null;
  created_at: string;
};

export type OrgSort = "created_desc" | "created_asc" | "name_asc" | "name_desc";

export function filterOrganizations<T extends OrgListItem>(
  orgs: readonly T[],
  query: string,
  status: string,
  sort: OrgSort,
): T[] {
  const byStatus = orgs.filter((o) => status === "all" || o.status === status);
  const filtered = searchArabic(
    byStatus,
    query,
    (o) => [o.name, o.name_en, o.slug, o.contact_email],
    { emptyQuery: "all" },
  ).map((result) => result.item);
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "ar");
  const byDate = (a: T, b: T) => a.created_at.localeCompare(b.created_at);
  return [...filtered].sort((a, b) => {
    switch (sort) {
      case "created_asc":
        return byDate(a, b);
      case "name_asc":
        return byName(a, b);
      case "name_desc":
        return byName(b, a);
      default:
        return byDate(b, a);
    }
  });
}

export type PlatformStats = {
  total_organizations: number;
  active_organizations: number;
  suspended_organizations: number;
  archived_organizations: number;
  active_subscriptions: number;
  expiring_subscriptions: number;
  total_users: number;
  growth: { month: string; count: number }[];
};

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Defensive parse of the jsonb returned by platform_dashboard_stats(). */
export function parsePlatformStats(raw: unknown): PlatformStats {
  const r = (raw ?? {}) as Record<string, unknown>;
  const growth = Array.isArray(r["growth"])
    ? r["growth"].flatMap((g) => {
        const row = (g ?? {}) as Record<string, unknown>;
        return typeof row["month"] === "string"
          ? [{ month: row["month"], count: num(row["count"]) }]
          : [];
      })
    : [];
  return {
    total_organizations: num(r["total_organizations"]),
    active_organizations: num(r["active_organizations"]),
    suspended_organizations: num(r["suspended_organizations"]),
    archived_organizations: num(r["archived_organizations"]),
    active_subscriptions: num(r["active_subscriptions"]),
    expiring_subscriptions: num(r["expiring_subscriptions"]),
    total_users: num(r["total_users"]),
    growth,
  };
}

export type OrgSummary = {
  members_active: number;
  members_invited: number;
  members_suspended: number;
  branches_active: number;
  branches_total: number;
  owners: { name: string; email: string | null; status: string }[];
};

/** Defensive parse of the jsonb returned by platform_organization_summary(_org). */
export function parseOrgSummary(raw: unknown): OrgSummary {
  const r = (raw ?? {}) as Record<string, unknown>;
  const owners = Array.isArray(r["owners"])
    ? r["owners"].flatMap((o) => {
        const row = (o ?? {}) as Record<string, unknown>;
        return typeof row["name"] === "string"
          ? [
              {
                name: row["name"],
                email: typeof row["email"] === "string" ? row["email"] : null,
                status: typeof row["status"] === "string" ? row["status"] : "",
              },
            ]
          : [];
      })
    : [];
  return {
    members_active: num(r["members_active"]),
    members_invited: num(r["members_invited"]),
    members_suspended: num(r["members_suspended"]),
    branches_active: num(r["branches_active"]),
    branches_total: num(r["branches_total"]),
    owners,
  };
}
