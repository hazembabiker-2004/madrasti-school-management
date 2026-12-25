import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { BranchInput, DepartmentInput, OrgProfileInput, OrgSettingsInput } from "@/lib/org";
import { offlineRead, READ_TTL_MS } from "@/lib/offline";
import { fetchAllRows } from "@/lib/pagination";
import { unwrap } from "@/lib/session";

export type Organization = Tables<"organizations">;
export type OrganizationSettings = Tables<"organization_settings">;
export type Branch = Tables<"branches">;
export type Department = Tables<"departments">;

// Explicit column lists instead of select("*"), so a sensitive column added
// to a table later is never shipped to the browser by default.
const ORGANIZATION_COLUMNS =
  "id, name, name_en, slug, status, country_code, currency_code, locale, timezone, contact_email, contact_phone, address, logo_path, created_by, created_at, updated_at, archived_at";
const ORGANIZATION_SETTINGS_COLUMNS =
  "organization_id, date_format, number_format, week_start, branding, updated_at";
const BRANCH_COLUMNS =
  "id, organization_id, name, code, address, phone, email, status, manager_membership_id, created_by, created_at, updated_at, archived_at";
const DEPARTMENT_COLUMNS =
  "id, organization_id, branch_id, name, code, status, created_by, created_at, updated_at";

// RLS can turn a forbidden update into a silent zero-row write. Ask for the
// row back and treat "nothing changed" as the permission error it is.
function expectRow<T>(rows: T[] | null): T {
  if (!rows || rows.length === 0) throw new Error("FORBIDDEN");
  return rows[0] as T;
}

export function orgProfileOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "profile"],
    queryFn: () =>
      offlineRead(
        orgId,
        "dashboard:profile",
        READ_TTL_MS.dashboard,
        async () => {
          const [org, settings] = await Promise.all([
            supabase
              .from("organizations")
              .select(ORGANIZATION_COLUMNS)
              .eq("id", orgId)
              .maybeSingle(),
            supabase
              .from("organization_settings")
              .select(ORGANIZATION_SETTINGS_COLUMNS)
              .eq("organization_id", orgId)
              .maybeSingle(),
          ]);
          return {
            organization: unwrap(org) as Organization | null,
            settings: unwrap(settings) as OrganizationSettings | null,
          };
        },
        // Contact details/address do not rest on the device.
        (profile) => ({
          ...profile,
          organization: profile.organization
            ? {
                ...profile.organization,
                contact_email: null,
                contact_phone: null,
                address: null,
              }
            : null,
        }),
      ),
    staleTime: 30_000,
  });
}

export function branchesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "branches"],
    queryFn: () =>
      offlineRead(
        orgId,
        "dashboard:branches",
        READ_TTL_MS.dashboard,
        () =>
          fetchAllRows<Branch>((from, to) =>
            supabase
              .from("branches")
              .select(BRANCH_COLUMNS)
              .eq("organization_id", orgId)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          ) as Promise<Branch[]>,
        // Branch contact details/address do not rest on the device.
        (rows) => rows.map((row) => ({ ...row, phone: null, email: null, address: null })),
      ),
    staleTime: 30_000,
  });
}

export function departmentsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "departments"],
    queryFn: () =>
      offlineRead(
        orgId,
        "dashboard:departments",
        READ_TTL_MS.dashboard,
        () =>
          fetchAllRows<Department>((from, to) =>
            supabase
              .from("departments")
              .select(DEPARTMENT_COLUMNS)
              .eq("organization_id", orgId)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          ) as Promise<Department[]>,
      ),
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
      .select(ORGANIZATION_COLUMNS),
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
      .select(ORGANIZATION_SETTINGS_COLUMNS),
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
      .select(BRANCH_COLUMNS)
      .single(),
  ) as Branch;
}

export async function updateBranch(orgId: string, branchId: string, input: BranchInput) {
  const rows = unwrap(
    await supabase
      .from("branches")
      .update(branchValues(input))
      .eq("id", branchId)
      .eq("organization_id", orgId)
      .select(BRANCH_COLUMNS),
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
      .select(DEPARTMENT_COLUMNS)
      .single(),
  ) as Department;
}

export async function updateDepartment(
  orgId: string,
  departmentId: string,
  input: DepartmentInput,
) {
  const rows = unwrap(
    await supabase
      .from("departments")
      .update(departmentValues(input))
      .eq("id", departmentId)
      .eq("organization_id", orgId)
      .select(DEPARTMENT_COLUMNS),
  ) as Department[];
  return expectRow(rows);
}
