import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  parseOrgSummary,
  parsePlatformStats,
  stripBidiControls,
  type CreateOrgInput,
  type OrgStatus,
} from "@/lib/platform";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";

// Narrow row types: only the columns the interface actually displays are
// selected, so extra columns (notes, features, contact details beyond the
// list search, ...) never leave the database for these screens.
export type Organization = Pick<
  Tables<"organizations">,
  | "id"
  | "name"
  | "name_en"
  | "slug"
  | "status"
  | "contact_email"
  | "country_code"
  | "currency_code"
  | "timezone"
  | "created_at"
>;
export type SubscriptionPlan = Pick<
  Tables<"subscription_plans">,
  "id" | "name_ar" | "name_en" | "price" | "currency_code" | "billing_interval"
>;
export type PlanName = Pick<SubscriptionPlan, "id" | "name_ar" | "name_en">;
export type Subscription = Pick<
  Tables<"subscriptions">,
  "id" | "organization_id" | "plan_id" | "status" | "period_start" | "period_end"
>;
export type SubscriptionWithPlan = Subscription & { plan: PlanName | null };

export type OrgWithSubscription = Organization & {
  currentSubscription: SubscriptionWithPlan | null;
};

const ORG_COLUMNS =
  "id,name,name_en,slug,status,contact_email,country_code,currency_code,timezone,created_at";
const SUBSCRIPTION_COLUMNS = "id,organization_id,plan_id,status,period_start,period_end";
const PLAN_COLUMNS = "id,name_ar,name_en,price,currency_code,billing_interval";
const PLAN_NAME_COLUMNS = "id,name_ar,name_en";

const CURRENT_SUB_STATUSES = ["trialing", "active", "past_due"];

export const platformStatsOptions = queryOptions({
  queryKey: ["platform", "stats"],
  queryFn: async () => parsePlatformStats(unwrap(await supabase.rpc("platform_dashboard_stats"))),
  staleTime: 30_000,
});

export const plansOptions = queryOptions({
  queryKey: ["platform", "plans"],
  queryFn: async () =>
    fetchAllRows<SubscriptionPlan>((from, to) =>
      supabase
        .from("subscription_plans")
        .select(PLAN_COLUMNS)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  staleTime: 60_000,
});

/**
 * All organizations with their current subscription. RLS only returns rows
 * the caller may see (platform.organizations.view sees every organization).
 */
export const organizationsOptions = queryOptions({
  queryKey: ["platform", "organizations"],
  queryFn: async (): Promise<OrgWithSubscription[]> => {
    const [orgs, subs, plans] = await Promise.all([
      fetchAllRows<Organization>((from, to) =>
        supabase
          .from("organizations")
          .select(ORG_COLUMNS)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
      fetchAllRows<Subscription>((from, to) =>
        supabase
          .from("subscriptions")
          .select(SUBSCRIPTION_COLUMNS)
          .in("status", CURRENT_SUB_STATUSES)
          .order("id", { ascending: true })
          .range(from, to),
      ),
      fetchAllRows<PlanName>((from, to) =>
        supabase
          .from("subscription_plans")
          .select(PLAN_NAME_COLUMNS)
          .eq("is_active", true)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ]);
    const planById = new Map(plans.map((p) => [p.id, p]));
    const subByOrg = new Map(
      subs.map((s) => [s.organization_id, { ...s, plan: planById.get(s.plan_id) ?? null }]),
    );
    return orgs.map((o) => ({
      ...o,
      currentSubscription: subByOrg.get(o.id) ?? null,
    }));
  },
  staleTime: 30_000,
});

export function organizationOptions(orgId: string) {
  return queryOptions({
    queryKey: ["platform", "organization", orgId],
    queryFn: async () => {
      const [org, summary, subs, plans] = await Promise.all([
        supabase.from("organizations").select(ORG_COLUMNS).eq("id", orgId).maybeSingle(),
        supabase.rpc("platform_organization_summary", { _org: orgId }),
        fetchAllRows<Subscription>((from, to) =>
          supabase
            .from("subscriptions")
            .select(SUBSCRIPTION_COLUMNS)
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        ),
        fetchAllRows<PlanName>((from, to) =>
          supabase
            .from("subscription_plans")
            .select(PLAN_NAME_COLUMNS)
            .eq("is_active", true)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);
      const planById = new Map(plans.map((p) => [p.id, p]));
      return {
        organization: unwrap(org) as Organization | null,
        summary: parseOrgSummary(unwrap(summary)),
        subscriptions: subs.map((s) => ({
          ...s,
          plan: planById.get(s.plan_id) ?? null,
        })),
      };
    },
    staleTime: 30_000,
  });
}

export async function createOrganization(input: CreateOrgInput): Promise<string> {
  return unwrap(
    await supabase.rpc("create_organization", {
      _name: stripBidiControls(input.name).trim(),
      _name_en: stripBidiControls(input.nameEn).trim(),
      _slug: input.slug.trim().toLowerCase(),
      _country: input.country.trim().toUpperCase(),
      _currency: input.currency.trim().toUpperCase(),
      _locale: input.locale,
      _timezone: input.timezone.trim(),
      _owner_name: stripBidiControls(input.ownerName).trim(),
      _owner_email: input.ownerEmail.trim().toLowerCase(),
      _plan_id: input.planId,
      _period_months: input.periodMonths,
    }),
  ) as string;
}

export async function setOrganizationStatus(orgId: string, status: OrgStatus): Promise<void> {
  unwrap(await supabase.rpc("platform_set_organization_status", { _org: orgId, _status: status }));
}

export async function assignSubscription(args: {
  orgId: string;
  planId: string;
  status: string;
  periodEnd: string;
  maxBranches: number | null;
  maxUsers: number | null;
}): Promise<string> {
  // The generated Args type marks the overrides optional; omit them when unset
  // so the database default (null = plan limits) applies.
  return unwrap(
    await supabase.rpc("platform_assign_subscription", {
      _org: args.orgId,
      _plan_id: args.planId,
      _status: args.status,
      _period_end: args.periodEnd,
      ...(args.maxBranches !== null ? { _max_branches: args.maxBranches } : {}),
      ...(args.maxUsers !== null ? { _max_users: args.maxUsers } : {}),
    }),
  ) as string;
}
