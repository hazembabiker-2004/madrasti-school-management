import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type {
  ActivityLog,
  AuditLog,
  OrganizationFeature,
  PlatformFeature,
  Subscription,
  SubscriptionInvoice,
  SubscriptionPlan,
  UsageMetric,
} from "@/lib/phase5-api";
import { fetchAllRows } from "@/lib/pagination";
import { likeTerm, PAGE_SIZE, unwrap } from "@/lib/session";

// Audit/activity logs and the subscription view, split out of
// phase5-api.ts (file-size standard); re-exported from there so existing
// "@/lib/phase5-api" imports keep working. Read-only queries only: the
// feature-toggle RPC and branding writes stay in phase5-api.ts.

const AUDIT_COLUMNS =
  "id, organization_id, actor_user_id, action, entity_type, entity_id, metadata, created_at";
const ACTIVITY_COLUMNS = "id, organization_id, user_id, activity, metadata, created_at";
const SUBSCRIPTION_COLUMNS =
  "id, organization_id, plan_id, status, period_start, period_end, max_branches_override, max_users_override, notes, created_at, updated_at";
const PLAN_COLUMNS =
  "id, code, name_ar, name_en, price, currency_code, billing_interval, max_branches, max_users, max_students, features, is_active, sort_order";
const INVOICE_COLUMNS =
  "id, organization_id, subscription_id, amount, currency_code, status, period_start, period_end, due_date, created_at";
const PLATFORM_FEATURE_COLUMNS = "key, name_ar, name_en, is_core, is_available, sort_order";
const ORGANIZATION_FEATURE_COLUMNS =
  "organization_id, feature_key, enabled, disabled_by_plan, updated_at";
const USAGE_COLUMNS = "id, organization_id, metric, value, measured_on";

/** Head-count query result: rethrow its error instead of reading count as 0. */
export function countOrThrow(result: { count: number | null; error: unknown }): number {
  if (result.error) throw result.error;
  return result.count ?? 0;
}

// -------------------------------------------------------------------- audit

export type AuditPage = { rows: AuditLog[]; total: number };

export function auditOptions(
  orgId: string,
  args: { page: number; entityType: string; query: string },
) {
  return queryOptions({
    queryKey: ["org", orgId, "audit", args],
    queryFn: async (): Promise<AuditPage> => {
      let q = supabase
        .from("audit_logs")
        .select(AUDIT_COLUMNS, { count: "exact" })
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .range((args.page - 1) * PAGE_SIZE, args.page * PAGE_SIZE - 1);
      if (args.entityType !== "all") q = q.eq("entity_type", args.entityType);
      if (args.query.trim()) q = q.ilike("action", likeTerm(args.query));
      const res = await q;
      return { rows: unwrap(res) as AuditLog[], total: res.count ?? 0 };
    },
    staleTime: 15_000,
  });
}

export type ActivityPage = { rows: ActivityLog[]; total: number };

export function activityOptions(orgId: string, args: { page: number; query: string }) {
  return queryOptions({
    queryKey: ["org", orgId, "activity", args],
    queryFn: async (): Promise<ActivityPage> => {
      let q = supabase
        .from("activity_logs")
        .select(ACTIVITY_COLUMNS, { count: "exact" })
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .range((args.page - 1) * PAGE_SIZE, args.page * PAGE_SIZE - 1);
      if (args.query.trim()) q = q.ilike("activity", likeTerm(args.query));
      const res = await q;
      return { rows: unwrap(res) as ActivityLog[], total: res.count ?? 0 };
    },
    staleTime: 15_000,
  });
}

// ------------------------------------------------------------- subscription

export type SubscriptionView = {
  subscriptions: Subscription[];
  plans: SubscriptionPlan[];
  invoices: SubscriptionInvoice[];
  usage: UsageMetric[];
  platformFeatures: PlatformFeature[];
  organizationFeatures: OrganizationFeature[];
  activeBranches: number;
  countedMembers: number;
};

export function subscriptionOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "subscription"],
    queryFn: async (): Promise<SubscriptionView> => {
      const [subs, plans, invoices, usage, platformFeatures, orgFeatures, branches, members] =
        await Promise.all([
          supabase
            .from("subscriptions")
            .select(SUBSCRIPTION_COLUMNS)
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false }),
          supabase
            .from("subscription_plans")
            .select(PLAN_COLUMNS)
            .order("sort_order", { ascending: true }),
          fetchAllRows<SubscriptionInvoice>((from, to) =>
            supabase
              .from("subscription_invoices")
              .select(INVOICE_COLUMNS)
              .eq("organization_id", orgId)
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          ),
          fetchAllRows<UsageMetric>((from, to) =>
            supabase
              .from("usage_metrics")
              .select(USAGE_COLUMNS)
              .eq("organization_id", orgId)
              .order("measured_on", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          ),
          supabase
            .from("platform_features")
            .select(PLATFORM_FEATURE_COLUMNS)
            .order("sort_order", { ascending: true }),
          supabase
            .from("organization_features")
            .select(ORGANIZATION_FEATURE_COLUMNS)
            .eq("organization_id", orgId),
          // Same counting as enforce_plan_limits: active branches only,
          // invited/active memberships only. RLS may scope these counts to
          // what the caller can see; the trigger remains the authority.
          supabase
            .from("branches")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", orgId)
            .eq("status", "active"),
          supabase
            .from("organization_memberships")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", orgId)
            .in("status", ["invited", "active"]),
        ]);
      return {
        subscriptions: unwrap(subs) as Subscription[],
        plans: unwrap(plans) as SubscriptionPlan[],
        invoices,
        usage,
        platformFeatures: unwrap(platformFeatures) as PlatformFeature[],
        organizationFeatures: unwrap(orgFeatures) as OrganizationFeature[],
        // A failed count must surface as an error, never as a false "0 used".
        activeBranches: countOrThrow(branches),
        countedMembers: countOrThrow(members),
      };
    },
    staleTime: 30_000,
  });
}
