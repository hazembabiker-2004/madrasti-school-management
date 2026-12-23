import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { BranchInput, DepartmentInput, OrgProfileInput, OrgSettingsInput } from "@/lib/org";
import { unwrap } from "@/lib/session";

export type Organization = Tables<"organizations">;
export type OrganizationSettings = Tables<"organization_settings">;
export type Branch = Tables<"branches">;
export type Department = Tables<"departments">;

// RLS can turn a forbidden update into a silent zero-row write. Ask for the
// row back and treat "nothing changed" as the permission error it is.
function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

export function orgProfileOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "profile"],
    queryFn: async () => {
      const [org, settings] = await Promise.all([
        supabase.from("organizations").select("*").eq("id", orgId).maybeSingle(),
        supabase
          .from("organization_settings")
          .select("*")
          .eq("organization_id", orgId)
          .maybeSingle(),
      ]);
      return {
        organization: unwrap(org) as Organization | null,
        settings: unwrap(settings) as OrganizationSettings | null,
      };
    },
    staleTime: 30_000,
  });
}

export function branchesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "branches"],
    queryFn: async () =>
      unwrap(
        await supabase
          .from("branches")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: true }),
      ) as Branch[],
    staleTime: 30_000,
  });
}

export function departmentsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "departments"],
    queryFn: async () =>
      unwrap(
        await supabase
          .from("departments")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: true }),
      ) as Department[],
    staleTime: 30_000,
  });
}

const orNull = (value: string) => value.trim() || null;

/** Only the columns the authenticated grant allows updating. */
export async function updateOrganization(orgId: string, input: OrgProfileInput) {
  const rows = unwrap(
    await supabase
      .from("organizations")
      .update({
        name: input.name.trim(),
        name_en: orNull(input.nameEn),
        country_code: input.country.trim().toUpperCase(),
        currency_code: input.currency.trim().toUpperCase(),
        locale: input.locale,
        timezone: input.timezone.trim(),
        contact_email: orNull(input.contactEmail)?.toLowerCase() ?? null,
        contact_phone: orNull(input.contactPhone),
        address: orNull(input.address),
      })
      .eq("id", orgId)
      .select("*"),
  ) as Organization[];
  return expectRow(rows);
}

export async function updateOrganizationSettings(orgId: string, input: OrgSettingsInput) {
  const rows = unwrap(
    await supabase
      .from("organization_settings")
      .update({
        date_format: input.dateFormat,
        number_format: input.numberFormat,
        week_start: input.weekStart,
      })
      .eq("organization_id", orgId)
      .select("*"),
  ) as OrganizationSettings[];
  return expectRow(rows);
}

function branchValues(input: BranchInput) {
  return {
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    address: orNull(input.address),
    phone: orNull(input.phone),
    email: orNull(input.email)?.toLowerCase() ?? null,
    status: input.status,
  };
}

export async function createBranch(orgId: string, userId: string, input: BranchInput) {
  return unwrap(
    await supabase
      .from("branches")
      .insert({ organization_id: orgId, created_by: userId, ...branchValues(input) })
      .select("*")
      .single(),
  ) as Branch;
}

export async function updateBranch(branchId: string, input: BranchInput) {
  const rows = unwrap(
    await supabase.from("branches").update(branchValues(input)).eq("id", branchId).select("*"),
  ) as Branch[];
  return expectRow(rows);
}

function departmentValues(input: DepartmentInput) {
  return {
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    branch_id: input.branchId || null,
    status: input.status,
  };
}

export async function createDepartment(orgId: string, userId: string, input: DepartmentInput) {
  return unwrap(
    await supabase
      .from("departments")
      .insert({ organization_id: orgId, created_by: userId, ...departmentValues(input) })
      .select("*")
      .single(),
  ) as Department;
}

export async function updateDepartment(departmentId: string, input: DepartmentInput) {
  const rows = unwrap(
    await supabase
      .from("departments")
      .update(departmentValues(input))
      .eq("id", departmentId)
      .select("*"),
  ) as Department[];
  return expectRow(rows);
}
