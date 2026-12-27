import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { BranchInput, DepartmentInput, OrgProfileInput, OrgSettingsInput } from "@/lib/org";
import { stripBidiControls } from "@/lib/notifications";
import { dedupeRequest } from "@/lib/live-cache";
import { getOfflineUserId, offlineRead, READ_TTL_MS } from "@/lib/offline";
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

export type OrgProfile = {
  organization: Organization | null;
  settings: OrganizationSettings | null;
};

/**
 * Raw home fetchers, shared by the per-domain queries below and the
 * bundled organization home (home-bundle.ts). Deduplicated in flight
 * under user+organization, so shell, page and bundle asking at once
 * start one request; the caller's AbortSignal cancels only its own
 * wait (live-cache reference counting) and reaches Supabase when the
 * last waiter leaves.
 */
function dedupeKey(orgId: string, label: string): string | null {
  const userId = getOfflineUserId();
  return userId ? `${userId}/${orgId}/${label}` : null;
}

export function fetchOrgProfile(orgId: string, signal?: AbortSignal): Promise<OrgProfile> {
  return dedupeRequest(
    dedupeKey(orgId, "profile"),
    (sharedSignal) =>
      offlineRead(
        orgId,
        "dashboard:profile",
        READ_TTL_MS.dashboard,
        async () => {
          const orgQuery = supabase
            .from("organizations")
            .select(ORGANIZATION_COLUMNS)
            .eq("id", orgId);
          const settingsQuery = supabase
            .from("organization_settings")
            .select(ORGANIZATION_SETTINGS_COLUMNS)
            .eq("organization_id", orgId);
          const [org, settings] = await Promise.all([
            orgQuery.abortSignal(sharedSignal).maybeSingle(),
            settingsQuery.abortSignal(sharedSignal).maybeSingle(),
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
        sharedSignal,
      ),
    signal,
  );
}

export function orgProfileOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "profile"],
    queryFn: ({ signal }) => fetchOrgProfile(orgId, signal),
    staleTime: 30_000,
  });
}

export function fetchBranches(orgId: string, signal?: AbortSignal): Promise<Branch[]> {
  return dedupeRequest(
    dedupeKey(orgId, "branches"),
    (sharedSignal) =>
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
              .range(from, to)
              .abortSignal(sharedSignal),
          ) as Promise<Branch[]>,
        // Branch contact details/address do not rest on the device.
        (rows) => rows.map((row) => ({ ...row, phone: null, email: null, address: null })),
        sharedSignal,
      ),
    signal,
  );
}

export function branchesOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "branches"],
    queryFn: ({ signal }) => fetchBranches(orgId, signal),
    staleTime: 30_000,
  });
}

export function fetchDepartments(orgId: string, signal?: AbortSignal): Promise<Department[]> {
  return dedupeRequest(
    dedupeKey(orgId, "departments"),
    (sharedSignal) =>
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
              .range(from, to)
              .abortSignal(sharedSignal),
          ) as Promise<Department[]>,
        undefined,
        sharedSignal,
      ),
    signal,
  );
}

export function departmentsOptions(orgId: string) {
  return queryOptions({
    queryKey: ["org", orgId, "departments"],
    queryFn: ({ signal }) => fetchDepartments(orgId, signal),
    staleTime: 30_000,
  });
}

// Bidi controls never reach storage in names/addresses (pentest3 #12):
// a stored override would visually reorder the name everywhere it is
// shown, printed or exported. Legitimate Arabic joining is preserved.
const orNull = (value: string) => stripBidiControls(value).trim() || null;
const cleanName = (value: string) => stripBidiControls(value).trim();

/** Only the columns the authenticated grant allows updating. */
export async function updateOrganization(orgId: string, input: OrgProfileInput) {
  const rows = unwrap(
    await supabase
      .from("organizations")
      .update({
        name: cleanName(input.name),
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
    name: cleanName(input.name),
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
    name: cleanName(input.name),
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

/**
 * Logo re-encoding (pentest3 #11). The uploaded file used to be stored
 * byte-for-byte, so EXIF location/device metadata and any payload
 * appended after the image data were preserved in storage and served
 * back through signed URLs. The logo is now decoded and re-encoded
 * from pixels before upload: metadata, appended payloads and extra
 * frames cannot survive, EXIF orientation is baked into the pixels,
 * and dimensions are capped. Output is PNG (transparency preserved),
 * falling back to WebP, then to a smaller canvas, only if PNG would
 * exceed the storage size limit. A file that does not decode as an
 * image is refused -- the original bytes are never uploaded as a
 * fallback.
 */
const LOGO_MAX_DIMENSION = 1024;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

async function decodeLogo(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("LOGO_DECODE_FAILED"));
      image.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function reencodeLogoFile(file: File): Promise<File> {
  let decoded: Awaited<ReturnType<typeof decodeLogo>>;
  try {
    decoded = await decodeLogo(file);
  } catch {
    throw new Error("LOGO_TYPE_INVALID");
  }
  try {
    if (decoded.width <= 0 || decoded.height <= 0) throw new Error("LOGO_TYPE_INVALID");
    for (const maxDimension of [LOGO_MAX_DIMENSION, 512]) {
      const scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(decoded.width * scale));
      canvas.height = Math.max(1, Math.round(decoded.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("LOGO_TYPE_INVALID");
      context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
      for (const [type, quality] of [
        ["image/png", undefined],
        ["image/webp", 0.92],
      ] as const) {
        const blob = await canvasBlob(canvas, type, quality);
        if (blob && blob.size > 0 && blob.size <= LOGO_MAX_BYTES && blob.type === type) {
          const extension = type === "image/png" ? "png" : "webp";
          return new File([blob], `logo.${extension}`, { type });
        }
      }
    }
    throw new Error("LOGO_SIZE_INVALID");
  } finally {
    decoded.close();
  }
}
