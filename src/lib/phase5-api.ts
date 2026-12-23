import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  isLogoPath,
  logoPath,
  logoSignatureMatches,
  selectOrphanLogoPaths,
  validateLogoFile,
  type Branding,
  type SchemeInput,
} from "@/lib/phase5";
import { likeTerm, PAGE_SIZE, unwrap } from "@/lib/session";

export type IdentifierScheme = Tables<"identifier_schemes">;
export type IdentifierSequence = Tables<"identifier_sequences">;
export type IssuedIdentifier = Tables<"issued_identifiers">;
export type RegistrationCode = Tables<"registration_codes">;
export type AuditLog = Tables<"audit_logs">;
export type ActivityLog = Tables<"activity_logs">;
export type Subscription = Tables<"subscriptions">;
export type SubscriptionPlan = Tables<"subscription_plans">;
export type SubscriptionInvoice = Tables<"subscription_invoices">;
export type PlatformFeature = Tables<"platform_features">;
export type OrganizationFeature = Tables<"organization_features">;
export type UsageMetric = Tables<"usage_metrics">;

// RLS can turn a forbidden update into a silent zero-row write. Ask for the
// row back and treat "nothing changed" as the permission error it is.
function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

// ------------------------------------------------------------- registration

export function schemesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "schemes"],
    queryFn: async () =>
      unwrap(
        await supabase
          .from("identifier_schemes")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: true }),
      ) as IdentifierScheme[],
    staleTime: 30_000,
  });
}

export function sequencesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "sequences"],
    queryFn: async () =>
      unwrap(
        await supabase
          .from("identifier_sequences")
          .select("*")
          .eq("organization_id", orgId)
          .order("scope_key", { ascending: true }),
      ) as IdentifierSequence[],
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
        .select("*", { count: "exact" })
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
      unwrap(
        await supabase
          .from("registration_codes")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(100),
      ) as RegistrationCode[],
    staleTime: 15_000,
  });
}

/** People that may be linked to an issued number (RLS-scoped by users.view). */
export function personsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "persons-lite"],
    queryFn: async () =>
      unwrap(
        await supabase
          .from("persons")
          .select("id, full_name")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .order("full_name", { ascending: true })
          .limit(500),
      ) as { id: string; full_name: string }[],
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
      .select("*")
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
      .select("*"),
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
      .select("*")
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
        .select("*", { count: "exact" })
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
        .select("*", { count: "exact" })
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
            .select("*")
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false }),
          supabase.from("subscription_plans").select("*").order("sort_order", { ascending: true }),
          supabase
            .from("subscription_invoices")
            .select("*")
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false })
            .limit(100),
          supabase
            .from("usage_metrics")
            .select("*")
            .eq("organization_id", orgId)
            .order("measured_on", { ascending: false })
            .limit(200),
          supabase.from("platform_features").select("*").order("sort_order", { ascending: true }),
          supabase.from("organization_features").select("*").eq("organization_id", orgId),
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
        invoices: unwrap(invoices) as SubscriptionInvoice[],
        usage: unwrap(usage) as UsageMetric[],
        platformFeatures: unwrap(platformFeatures) as PlatformFeature[],
        organizationFeatures: unwrap(orgFeatures) as OrganizationFeature[],
        activeBranches: branches.count ?? 0,
        countedMembers: members.count ?? 0,
      };
    },
    staleTime: 30_000,
  });
}

/** organization_features insert/update policies require organizations.manage. */
export async function setOrganizationFeature(
  orgId: string,
  userId: string,
  featureKey: string,
  enabled: boolean,
  exists: boolean,
) {
  if (exists) {
    const rows = unwrap(
      await supabase
        .from("organization_features")
        .update({ enabled, updated_by: userId, updated_at: new Date().toISOString() })
        .eq("organization_id", orgId)
        .eq("feature_key", featureKey)
        .select("*"),
    ) as OrganizationFeature[];
    return expectRow(rows);
  }
  return unwrap(
    await supabase
      .from("organization_features")
      .insert({
        organization_id: orgId,
        feature_key: featureKey,
        enabled,
        updated_by: userId,
      })
      .select("*")
      .single(),
  ) as OrganizationFeature;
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
 * Removes logo objects in the organization's folder that are no longer
 * referenced and older than the grace window (see selectOrphanLogoPaths).
 * Returns the paths whose removal failed so callers can surface pending
 * cleanup instead of silently leaving orphans. Deletion goes through the
 * Storage API, never a direct storage.objects row delete, which would
 * orphan the underlying object bytes.
 */
export async function cleanupOrphanLogos(
  orgId: string,
  keepPath: string | null,
): Promise<string[]> {
  const listed = await supabase.storage
    .from(LOGO_BUCKET)
    .list(orgId, { limit: 100, sortBy: { column: "created_at", order: "asc" } });
  // Listing failed: report cleanup as pending (keepPath is only a marker
  // for the caller, never a deletion target) so orphans are not silent.
  if (listed.error) return [keepPath ?? `${orgId}/`];
  const orphans = selectOrphanLogoPaths(orgId, listed.data ?? [], keepPath);
  if (orphans.length === 0) return [];
  const removed = await supabase.storage.from(LOGO_BUCKET).remove(orphans);
  return removed.error ? orphans : [];
}

export type LogoWriteResult = { path: string | null; cleanupFailed: string[] };

/**
 * Uploads to <orgId>/logo-<stamp>.<ext> (the exact shape the org-assets
 * policies pin), points organizations.logo_path at it, then removes the
 * old file and sweeps older orphans. Validation runs here too, not only
 * in the route, so no caller can bypass the type/size limits. If the row
 * update is refused, the new file is removed again; a previousPath that
 * is not this organization's own logo object is never deleted.
 */
export async function uploadLogo(
  orgId: string,
  file: File,
  previousPath: string | null,
): Promise<LogoWriteResult> {
  const invalid = validateLogoFile(file);
  if (invalid) throw new Error(invalid === "logoType" ? "LOGO_TYPE_INVALID" : "LOGO_SIZE_INVALID");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!logoSignatureMatches(file.type, head)) throw new Error("LOGO_TYPE_INVALID");
  const path = logoPath(orgId, file.type, Date.now());
  const uploaded = await supabase.storage
    .from(LOGO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploaded.error) throw uploaded.error;
  try {
    const rows = unwrap(
      await supabase.from("organizations").update({ logo_path: path }).eq("id", orgId).select("*"),
    ) as { logo_path: string | null }[];
    expectRow(rows);
  } catch (error) {
    await supabase.storage.from(LOGO_BUCKET).remove([path]);
    throw error;
  }
  const cleanupFailed: string[] = [];
  if (previousPath && previousPath !== path && isLogoPath(orgId, previousPath)) {
    const removed = await supabase.storage.from(LOGO_BUCKET).remove([previousPath]);
    if (removed.error) cleanupFailed.push(previousPath);
  }
  cleanupFailed.push(...(await cleanupOrphanLogos(orgId, path)));
  return { path, cleanupFailed };
}

export async function removeLogo(orgId: string, path: string | null): Promise<LogoWriteResult> {
  const rows = unwrap(
    await supabase.from("organizations").update({ logo_path: null }).eq("id", orgId).select("*"),
  ) as { logo_path: string | null }[];
  expectRow(rows);
  const cleanupFailed: string[] = [];
  if (path && isLogoPath(orgId, path)) {
    const removed = await supabase.storage.from(LOGO_BUCKET).remove([path]);
    if (removed.error) cleanupFailed.push(path);
  }
  cleanupFailed.push(...(await cleanupOrphanLogos(orgId, null)));
  return { path: null, cleanupFailed };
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
      .select("*"),
  ) as { branding: unknown }[];
  return expectRow(rows);
}
