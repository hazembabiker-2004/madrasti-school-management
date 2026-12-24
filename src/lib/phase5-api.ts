import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  isLogoPath,
  logoPath,
  planLogoOrphanSweep,
  sniffLogoType,
  validateLogoFile,
  type Branding,
  type SchemeInput,
} from "@/lib/phase5";
import { fetchAllRows } from "@/lib/pagination";
import { likeTerm, PAGE_SIZE, unwrap } from "@/lib/session";

// SCHEME_COLUMNS deliberately omits created_by (actor id the interface
// never shows), so the row type omits it too instead of claiming it.
export type IdentifierScheme = Omit<Tables<"identifier_schemes">, "created_by">;
export type IdentifierSequence = Tables<"identifier_sequences">;
export type IssuedIdentifier = Tables<"issued_identifiers">;
export type RegistrationCode = Tables<"registration_codes">;
export type AuditLog = Tables<"audit_logs">;
export type ActivityLog = Tables<"activity_logs">;
export type Subscription = Tables<"subscriptions">;
export type SubscriptionPlan = Tables<"subscription_plans">;
export type SubscriptionInvoice = Tables<"subscription_invoices">;
export type PlatformFeature = Tables<"platform_features">;
// ORGANIZATION_FEATURE_COLUMNS omits updated_by for the same reason.
export type OrganizationFeature = Omit<Tables<"organization_features">, "updated_by">;
export type UsageMetric = Tables<"usage_metrics">;

// Explicit column lists instead of select("*"), so a sensitive column
// added to a table later is never shipped to the browser by default and
// actor ids the interface does not show stay server-side.
const SCHEME_COLUMNS =
  "id, organization_id, entity_type, name, prefix, suffix, separator, include_year, academic_year, include_branch_code, include_department_code, sequence_length, start_number, reset_policy, allow_manual, is_active, created_at, updated_at";
const SEQUENCE_COLUMNS = "id, organization_id, scheme_id, scope_key, current_value, updated_at";
const ISSUED_COLUMNS =
  "id, organization_id, scheme_id, identifier, sequence_value, is_manual, branch_id, department_id, person_id, issued_at";
const REGISTRATION_CODE_COLUMNS =
  "id, organization_id, code, purpose, person_id, expires_at, used_at, created_at";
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

// RLS can turn a forbidden update into a silent zero-row write. Ask for the
// row back and treat "nothing changed" as the permission error it is.
function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

/** Head-count query result: rethrow its error instead of reading count as 0. */
export function countOrThrow(result: { count: number | null; error: unknown }): number {
  if (result.error) throw result.error;
  return result.count ?? 0;
}

// ------------------------------------------------------------- registration

export function schemesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "schemes"],
    queryFn: async () =>
      fetchAllRows<IdentifierScheme>((from, to) =>
        supabase
          .from("identifier_schemes")
          .select(SCHEME_COLUMNS)
          .eq("organization_id", orgId)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
    staleTime: 30_000,
  });
}

export function sequencesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "sequences"],
    queryFn: async () =>
      fetchAllRows<IdentifierSequence>((from, to) =>
        supabase
          .from("identifier_sequences")
          .select(SEQUENCE_COLUMNS)
          .eq("organization_id", orgId)
          .order("scope_key", { ascending: true })
          .order("scheme_id", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
    staleTime: 30_000,
  });
}

export type IssuedPage = { rows: IssuedIdentifier[]; total: number };

export function issuedOptions(
  orgId: string,
  args: { page: number; query: string; schemeId: string; manual: string },
) {
  return queryOptions({
    queryKey: ["org", orgId, "issued", args],
    queryFn: async (): Promise<IssuedPage> => {
      let q = supabase
        .from("issued_identifiers")
        .select(ISSUED_COLUMNS, { count: "exact" })
        .eq("organization_id", orgId)
        .order("issued_at", { ascending: false })
        .range((args.page - 1) * PAGE_SIZE, args.page * PAGE_SIZE - 1);
      if (args.schemeId !== "all") q = q.eq("scheme_id", args.schemeId);
      if (args.manual === "manual") q = q.eq("is_manual", true);
      if (args.manual === "generated") q = q.eq("is_manual", false);
      if (args.query.trim()) q = q.ilike("identifier", likeTerm(args.query));
      const res = await q;
      return { rows: unwrap(res) as IssuedIdentifier[], total: res.count ?? 0 };
    },
    staleTime: 15_000,
  });
}

export function registrationCodesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "registration-codes"],
    queryFn: async () =>
      fetchAllRows<Omit<RegistrationCode, "created_by">>((from, to) =>
        supabase
          .from("registration_codes")
          .select(REGISTRATION_CODE_COLUMNS)
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
    staleTime: 15_000,
  });
}

/** People that may be linked to an issued number (RLS-scoped by users.view). */
export function personsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "persons-lite"],
    queryFn: async () =>
      fetchAllRows<{ id: string; full_name: string }>((from, to) =>
        supabase
          .from("persons")
          .select("id, full_name")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("full_name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
    staleTime: 60_000,
  });
}

function schemeValues(input: SchemeInput) {
  return {
    name: input.name.trim(),
    prefix: input.prefix.trim().toUpperCase(),
    suffix: input.suffix.trim().toUpperCase(),
    separator: input.separator,
    include_year: input.includeYear,
    academic_year: input.academicYear.trim() || null,
    include_branch_code: input.includeBranchCode,
    include_department_code: input.includeDepartmentCode,
    sequence_length: input.sequenceLength,
    start_number: input.startNumber,
    reset_policy: input.resetPolicy,
    allow_manual: input.allowManual,
    is_active: input.isActive,
  };
}

export async function createScheme(orgId: string, userId: string, input: SchemeInput) {
  return unwrap(
    await supabase
      .from("identifier_schemes")
      .insert({
        organization_id: orgId,
        entity_type: input.entityType,
        created_by: userId,
        ...schemeValues(input),
      })
      .select(SCHEME_COLUMNS)
      .single(),
  ) as IdentifierScheme;
}

/** entity_type is not in the update grant, so it never changes after creation. */
export async function updateScheme(schemeId: string, input: SchemeInput) {
  const rows = unwrap(
    await supabase
      .from("identifier_schemes")
      .update(schemeValues(input))
      .eq("id", schemeId)
      .select(SCHEME_COLUMNS),
  ) as IdentifierScheme[];
  return expectRow(rows);
}

export async function generateIdentifier(args: {
  schemeId: string;
  branchId?: string;
  departmentId?: string;
  personId?: string;
}): Promise<string> {
  return unwrap(
    await supabase.rpc("generate_identifier", {
      _scheme: args.schemeId,
      ...(args.branchId ? { _branch: args.branchId } : {}),
      ...(args.departmentId ? { _department: args.departmentId } : {}),
      ...(args.personId ? { _person: args.personId } : {}),
    }),
  ) as string;
}

export async function assignManualIdentifier(args: {
  schemeId: string;
  identifier: string;
  branchId?: string;
  personId?: string;
}): Promise<string> {
  return unwrap(
    await supabase.rpc("assign_manual_identifier", {
      _scheme: args.schemeId,
      _identifier: args.identifier.trim(),
      ...(args.branchId ? { _branch: args.branchId } : {}),
      ...(args.personId ? { _person: args.personId } : {}),
    }),
  ) as string;
}

export async function createRegistrationCode(
  orgId: string,
  userId: string,
  args: { purpose: string; expiresAt: string; personId?: string },
) {
  return unwrap(
    await supabase
      .from("registration_codes")
      .insert({
        organization_id: orgId,
        purpose: args.purpose.trim() || "enrollment",
        expires_at: args.expiresAt,
        created_by: userId,
        ...(args.personId ? { person_id: args.personId } : {}),
      })
      .select(REGISTRATION_CODE_COLUMNS)
      .single(),
  ) as RegistrationCode;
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

/**
 * Feature toggles go through the set_organization_feature RPC: direct
 * insert/update on organization_features is revoked (070000), and the
 * RPC enforces organizations.manage, core-feature and plan-entitlement
 * rules plus disabled_by_plan bookkeeping server-side.
 */
export async function setOrganizationFeature(
  orgId: string,
  featureKey: string,
  enabled: boolean,
): Promise<void> {
  unwrap(
    await supabase.rpc("set_organization_feature", {
      _org: orgId,
      _feature: featureKey,
      _enabled: enabled,
    }),
  );
}

// ----------------------------------------------------------------- branding

export const LOGO_BUCKET = "org-assets";

/** Signed logo URLs live 15 minutes; the branding query refetches sooner. */
export const LOGO_SIGNED_URL_SECONDS = 900;

/**
 * The bucket is private; members read through a short-lived signed URL.
 * Only this organization's own logo path is ever signed — a foreign or
 * malformed logo_path value yields null instead of a signing attempt.
 * (The storage SELECT policy is still the authority; this is depth.)
 */
export async function signedLogoUrl(orgId: string, path: string): Promise<string | null> {
  if (!isLogoPath(orgId, path)) return null;
  const { data, error } = await supabase.storage
    .from(LOGO_BUCKET)
    .createSignedUrl(path, LOGO_SIGNED_URL_SECONDS);
  if (error) return null;
  return data.signedUrl;
}

/**
 * Outcome of an orphan sweep. `pending` is true when cleanup could not be
 * proven complete — the referenced path could not be re-read, the folder
 * listing failed, or some removals failed — and `failed` names the exact
 * paths whose removal failed (each once). `skipped` names objects kept
 * only because their created_at is unprovable (see planLogoOrphanSweep);
 * they are reported, never silently left forever. `candidates` is the
 * planned deletion set, which a dry run reports without deleting.
 */
export type LogoCleanupResult = {
  pending: boolean;
  failed: string[];
  skipped: string[];
  candidates: string[];
};

/**
 * Removes logo objects in the organization's folder that are no longer
 * referenced and older than the grace window (see planLogoOrphanSweep).
 * The referenced logo_path is re-read from the database at sweep time and
 * kept alongside `keepPath`, so a logo another admin just uploaded is
 * never swept on a stale caller's word; if that re-read fails, nothing is
 * deleted. Deletion goes through the Storage API, never a direct
 * storage.objects row delete, which would orphan the underlying object
 * bytes. The list limit of 100 is ample: SQL caps an organization at 10
 * logo objects.
 */
export async function cleanupOrphanLogos(
  orgId: string,
  keepPath: string | null,
  options: { dryRun?: boolean } = {},
): Promise<LogoCleanupResult> {
  const current = await supabase
    .from("organizations")
    .select("logo_path")
    .eq("id", orgId)
    .maybeSingle();
  if (current.error) return { pending: true, failed: [], skipped: [], candidates: [] };
  const listed = await supabase.storage
    .from(LOGO_BUCKET)
    .list(orgId, { limit: 100, sortBy: { column: "created_at", order: "asc" } });
  if (listed.error) return { pending: true, failed: [], skipped: [], candidates: [] };
  const plan = planLogoOrphanSweep(orgId, listed.data ?? [], [
    keepPath,
    current.data?.logo_path ?? null,
  ]);
  const base = { skipped: plan.skippedInvalidCreatedAt, candidates: plan.orphans };
  if (plan.orphans.length === 0 || options.dryRun) {
    return { pending: false, failed: [], ...base };
  }
  const removed = await supabase.storage.from(LOGO_BUCKET).remove(plan.orphans);
  return removed.error
    ? { pending: true, failed: plan.orphans, ...base }
    : { pending: false, failed: [], ...base };
}

export type LogoWriteResult = {
  path: string | null;
  cleanupFailed: string[];
  cleanupPending: boolean;
};

/** Merges a direct removal failure with the sweep outcome, deduplicated. */
function logoWriteResult(
  path: string | null,
  directFailed: string[],
  sweep: LogoCleanupResult,
): LogoWriteResult {
  const cleanupFailed = [...new Set([...directFailed, ...sweep.failed])];
  return { path, cleanupFailed, cleanupPending: sweep.pending || cleanupFailed.length > 0 };
}

/**
 * Uploads to <orgId>/logo-<stamp>.<ext> (the exact shape the org-assets
 * policies pin), points organizations.logo_path at it, then removes the
 * old file and sweeps older orphans. Validation runs here too, not only
 * in the route, so no caller can bypass the type/size limits or the
 * magic-byte check. If the row update is refused, the new file is
 * removed again; a previousPath that is not this organization's own
 * logo object is never deleted.
 */
export async function uploadLogo(
  orgId: string,
  file: File,
  previousPath: string | null,
): Promise<LogoWriteResult> {
  // Defense in depth at the write boundary: declared type/size plus magic
  // bytes must agree, whatever the calling form already checked.
  const invalid = validateLogoFile(file);
  if (invalid) throw new Error(invalid === "logoType" ? "LOGO_TYPE_INVALID" : "LOGO_SIZE_INVALID");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (sniffLogoType(head) !== file.type) throw new Error("LOGO_TYPE_INVALID");
  const path = logoPath(orgId, file.type, Date.now());
  const uploaded = await supabase.storage
    .from(LOGO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploaded.error) throw uploaded.error;
  try {
    const rows = unwrap(
      await supabase
        .from("organizations")
        .update({ logo_path: path })
        .eq("id", orgId)
        .select("id, logo_path"),
    ) as { logo_path: string | null }[];
    expectRow(rows);
  } catch (error) {
    await supabase.storage.from(LOGO_BUCKET).remove([path]);
    throw error;
  }
  const directFailed: string[] = [];
  if (previousPath && previousPath !== path && isLogoPath(orgId, previousPath)) {
    const removed = await supabase.storage.from(LOGO_BUCKET).remove([previousPath]);
    if (removed.error) directFailed.push(previousPath);
  }
  return logoWriteResult(path, directFailed, await cleanupOrphanLogos(orgId, path));
}

export async function removeLogo(orgId: string, path: string | null): Promise<LogoWriteResult> {
  const rows = unwrap(
    await supabase
      .from("organizations")
      .update({ logo_path: null })
      .eq("id", orgId)
      .select("id, logo_path"),
  ) as { logo_path: string | null }[];
  expectRow(rows);
  const directFailed: string[] = [];
  if (path && isLogoPath(orgId, path)) {
    const removed = await supabase.storage.from(LOGO_BUCKET).remove([path]);
    if (removed.error) directFailed.push(path);
  }
  return logoWriteResult(null, directFailed, await cleanupOrphanLogos(orgId, null));
}

export async function updateBranding(orgId: string, branding: Branding) {
  const rows = unwrap(
    await supabase
      .from("organization_settings")
      .update({
        branding: {
          primaryColor: branding.primaryColor.toLowerCase(),
          accentColor: branding.accentColor.toLowerCase(),
        },
      })
      .eq("organization_id", orgId)
      .select("organization_id, branding"),
  ) as { branding: unknown }[];
  return expectRow(rows);
}
