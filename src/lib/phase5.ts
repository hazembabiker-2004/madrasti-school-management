// Pure logic for registration numbers, audit/activity, subscription limits
// and organization branding. Every rule mirrors the SQL foundation
// (identifier_schemes checks, generate_identifier/assign_manual_identifier,
// plan-limit triggers, org-assets storage policies); the database and
// storage policies stay the authority.

import { hasPermAll, ORG_PERMS, type PermRow } from "@/lib/org";
import { searchArabic } from "@/lib/ux/arabic-search";

export const ENTITY_TYPES = ["student", "teacher", "employee", "guardian", "other"] as const;
export const RESET_POLICIES = ["never", "yearly", "per_branch", "yearly_per_branch"] as const;
export const SEPARATORS = ["-", "/", ".", "_", ""] as const;

export type SchemeInput = {
  name: string;
  entityType: string;
  prefix: string;
  suffix: string;
  separator: string;
  includeYear: boolean;
  academicYear: string;
  includeBranchCode: boolean;
  includeDepartmentCode: boolean;
  sequenceLength: number;
  startNumber: number;
  resetPolicy: string;
  allowManual: boolean;
  isActive: boolean;
};

export type SchemeErrors = Partial<Record<keyof SchemeInput, string>>;

/** Error values are translation keys under registration.validation.* */
export function validateScheme(input: SchemeInput): SchemeErrors {
  const errors: SchemeErrors = {};
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) errors.name = "name";
  if (!/^[a-z_]{2,30}$/.test(input.entityType)) errors.entityType = "entityType";
  if (!/^[A-Za-z0-9]{0,10}$/.test(input.prefix.trim())) errors.prefix = "affix";
  if (!/^[A-Za-z0-9]{0,10}$/.test(input.suffix.trim())) errors.suffix = "affix";
  if (!(SEPARATORS as readonly string[]).includes(input.separator)) errors.separator = "separator";
  if (input.academicYear.trim() && !/^[0-9]{2,4}$/.test(input.academicYear.trim()))
    errors.academicYear = "academicYear";
  if (
    !Number.isInteger(input.sequenceLength) ||
    input.sequenceLength < 1 ||
    input.sequenceLength > 12
  )
    errors.sequenceLength = "sequenceLength";
  if (
    !Number.isSafeInteger(input.startNumber) ||
    input.startNumber < 0 ||
    input.startNumber > 999_999_999_999
  )
    errors.startNumber = "startNumber";
  if (!(RESET_POLICIES as readonly string[]).includes(input.resetPolicy))
    errors.resetPolicy = "resetPolicy";
  return errors;
}

export type SchemeLike = {
  prefix: string;
  suffix: string;
  separator: string;
  include_year: boolean;
  academic_year: string | null;
  include_branch_code: boolean;
  include_department_code: boolean;
  sequence_length: number;
  start_number: number;
};

/**
 * The identifier generate_identifier would compose for a sequence value,
 * with placeholder branch/department codes. Mirrors the SQL part order:
 * prefix, year, branch code, department code, padded sequence, suffix.
 */
export function previewIdentifier(
  scheme: SchemeLike,
  value: number,
  opts: { year?: string; branchCode?: string; departmentCode?: string } = {},
): string {
  const parts: string[] = [];
  if (scheme.prefix) parts.push(scheme.prefix);
  if (scheme.include_year)
    parts.push(scheme.academic_year || opts.year || String(new Date().getFullYear()));
  if (scheme.include_branch_code) parts.push(opts.branchCode || "BR");
  if (scheme.include_department_code) parts.push(opts.departmentCode || "DEP");
  const raw = String(value);
  parts.push(
    raw.length >= scheme.sequence_length ? raw : raw.padStart(scheme.sequence_length, "0"),
  );
  if (scheme.suffix) parts.push(scheme.suffix);
  return parts.join(scheme.separator);
}

/** Mirrors assign_manual_identifier: ^[A-Za-z0-9./_-]{1,60}$ after trimming. */
export const MANUAL_IDENTIFIER_RE = /^[A-Za-z0-9./_-]{1,60}$/;

export function validateManualIdentifier(value: string): boolean {
  return MANUAL_IDENTIFIER_RE.test(value.trim());
}

export type SchemeListItem = {
  name: string;
  entity_type: string;
  prefix: string;
  is_active: boolean;
};

/** activeFilter: "all" | "active" | "inactive". */
export function filterSchemes<T extends SchemeListItem>(
  schemes: readonly T[],
  query: string,
  entityType: string,
  activeFilter: string,
): T[] {
  const filtered = schemes.filter((s) => {
    if (entityType !== "all" && s.entity_type !== entityType) return false;
    if (activeFilter === "active" && !s.is_active) return false;
    if (activeFilter === "inactive" && s.is_active) return false;
    return true;
  });
  return searchArabic(filtered, query, (s) => [s.name, s.entity_type, s.prefix], {
    emptyQuery: "all",
  }).map((result) => result.item);
}

/** Human scope label parts for an identifier_sequences.scope_key. */
export function parseScopeKey(scopeKey: string): { year: string | null; branchId: string | null } {
  let year: string | null = null;
  let branchId: string | null = null;
  for (const part of scopeKey.split("|")) {
    if (part.startsWith("y:")) year = part.slice(2) || null;
    if (part.startsWith("b:")) branchId = part.slice(2) || null;
  }
  return { year, branchId };
}

export type RegistrationCodeLike = {
  expires_at: string;
  used_at: string | null;
};

export function registrationCodeStatus(
  code: RegistrationCodeLike,
  now: Date = new Date(),
): "used" | "expired" | "open" {
  if (code.used_at) return "used";
  return new Date(code.expires_at).getTime() <= now.getTime() ? "expired" : "open";
}

/**
 * Creating a registration code needs registration.generate
 * organization-wide in the interface: a branch-scoped generate grant may
 * issue identifiers in that branch, but codes are organization-level
 * credentials and are never offered on a branch-scoped grant.
 */
export function canCreateRegistrationCode(rows: readonly PermRow[] | null | undefined): boolean {
  return hasPermAll(rows, ORG_PERMS.registrationGenerate);
}

/**
 * Manual issuance is offered only for an active scheme that allows it,
 * mirroring generate: a deactivated scheme issues nothing, by hand or
 * otherwise.
 */
export function canIssueManualIdentifier(args: {
  canGenerate: boolean;
  allowManual: boolean;
  isActive: boolean;
}): boolean {
  return args.canGenerate && args.allowManual && args.isActive;
}

// ------------------------------------------------------------------ audit

export const AUDIT_ENTITY_TYPES = [
  "organizations",
  "organization_settings",
  "organization_features",
  "branches",
  "departments",
  "organization_memberships",
  "roles",
  "role_permissions",
  "user_roles",
  "user_permission_overrides",
  "user_branch_access",
  "user_department_access",
  "subscriptions",
  "subscription_plans",
  "identifier_schemes",
  "platform_settings",
  "support_access_grants",
] as const;

/** "branches.insert" -> { entity: "branches", op: "insert" } */
export function splitAuditAction(action: string): { entity: string; op: string } {
  const idx = action.lastIndexOf(".");
  if (idx <= 0) return { entity: action, op: "" };
  return { entity: action.slice(0, idx), op: action.slice(idx + 1) };
}

/** Short, non-sensitive display for an actor/entity uuid. */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

// ------------------------------------------------------------ subscription

export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "expired",
] as const;
export const CURRENT_SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due"] as const;
export const INVOICE_STATUSES = ["draft", "open", "paid", "void"] as const;

export type LimitState = {
  used: number;
  limit: number | null;
  /** 0..100, null when the plan sets no limit. */
  percent: number | null;
  reached: boolean;
  near: boolean;
};

/** Mirrors enforce_plan_limits: override wins over the plan value. */
export function effectiveLimit(
  override: number | null | undefined,
  planValue: number | null | undefined,
): number | null {
  return override ?? planValue ?? null;
}

export function limitState(used: number, limit: number | null): LimitState {
  if (limit === null) return { used, limit, percent: null, reached: false, near: false };
  const percent = limit <= 0 ? 100 : Math.min(100, Math.round((used / limit) * 100));
  return { used, limit, percent, reached: used >= limit, near: percent >= 80 && used < limit };
}

/** Whole days from today until a date (negative when past). */
export function daysUntil(date: string, today: Date = new Date()): number {
  const end = new Date(`${date}T00:00:00Z`).getTime();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((end - start) / 86_400_000);
}

/**
 * An organization feature may only be toggled when the current plan
 * includes it: the switch for a feature outside the plan stays disabled
 * even for organizations.manage, alongside core and unavailable features.
 */
export function canToggleOrganizationFeature(args: {
  canManage: boolean;
  isCore: boolean;
  isAvailable: boolean;
  inPlan: boolean;
}): boolean {
  return args.canManage && !args.isCore && args.isAvailable && args.inPlan;
}

export type UsageMetricLike = { metric: string; value: number; measured_on: string };

/** Latest row per metric, newest measurement first. */
export function latestUsage<T extends UsageMetricLike>(rows: readonly T[]): T[] {
  const byMetric = new Map<string, T>();
  for (const row of rows) {
    const prev = byMetric.get(row.metric);
    if (!prev || row.measured_on > prev.measured_on) byMetric.set(row.metric, row);
  }
  return [...byMetric.values()].sort((a, b) => a.metric.localeCompare(b.metric));
}

// --------------------------------------------------------------- branding

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Returns a translation key under branding.validation.*, or null when fine. */
export function validateLogoFile(file: { type: string; size: number }): string | null {
  if (!(file.type in LOGO_TYPES)) return "logoType";
  if (file.size <= 0 || file.size > LOGO_MAX_BYTES) return "logoSize";
  return null;
}

/**
 * Sniffs the real image type from magic bytes. file.type is attacker-chosen,
 * so a disguised SVG/HTML polyglot must not reach storage as "image/png".
 */
export function sniffLogoType(bytes: Uint8Array): string | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Decoded-pixel caps: a 2 MiB file can still declare gigapixel dimensions. */
export const LOGO_MAX_DIMENSION = 4096;
export const LOGO_MAX_PIXELS = 16_777_216; // 4096 x 4096

export type LogoDimensions = { width: number; height: number };

/**
 * Reads declared dimensions from the image header only (PNG IHDR,
 * JPEG SOF, WebP VP8/VP8L/VP8X) without decoding pixels. Returns null
 * when the header is truncated or malformed, so callers fail closed
 * instead of storing an image no decoder has vouched for.
 */
export function logoDimensions(bytes: Uint8Array, mimeType: string): LogoDimensions | null {
  const u16be = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  const u32be = (at: number) =>
    bytes[at]! * 0x1000000 + (bytes[at + 1]! << 16) + (bytes[at + 2]! << 8) + bytes[at + 3]!;
  const u24le = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
  if (mimeType === "image/png") {
    // Signature (8) + IHDR length/type (8) + width/height (8).
    if (bytes.length < 24) return null;
    const ihdr = [0x49, 0x48, 0x44, 0x52].every((b, i) => bytes[12 + i] === b);
    return ihdr ? { width: u32be(16), height: u32be(20) } : null;
  }
  if (mimeType === "image/jpeg") {
    // Walk marker segments to a Start-Of-Frame (C0-CF except C4/C8/CC).
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        at += 2;
        continue;
      }
      const length = u16be(at + 2);
      if (length < 2) return null;
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      // Dimensions sit in the first bytes of SOF; the rest of the
      // segment need not be present to read them.
      if (isSof) return length >= 7 ? { width: u16be(at + 7), height: u16be(at + 5) } : null;
      if (at + 2 + length > bytes.length) return null;
      at += 2 + length;
    }
    return null;
  }
  if (mimeType === "image/webp") {
    if (bytes.length < 30) return null;
    const fourCc = String.fromCharCode(...bytes.slice(12, 16));
    if (fourCc === "VP8X") return { width: u24le(24) + 1, height: u24le(27) + 1 };
    if (fourCc === "VP8L") {
      if (bytes[20] !== 0x2f) return null;
      const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! * 0x1000000);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (fourCc === "VP8 ") {
      // Frame tag (3) + start code 9D 01 2A (3) + scaled dims (2+2).
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
      const u16le = (i: number) => bytes[i]! | (bytes[i + 1]! << 8);
      return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    }
    return null;
  }
  return null;
}

/** Translation-key suffix under branding.validation.*, or null when fine. */
export function validateLogoDimensions(dimensions: LogoDimensions | null): string | null {
  if (!dimensions) return "logoDimensions";
  const { width, height } = dimensions;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > LOGO_MAX_DIMENSION ||
    height > LOGO_MAX_DIMENSION ||
    width * height > LOGO_MAX_PIXELS
  )
    return "logoDimensions";
  return null;
}

const ORG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Storage path required by the org-assets policies:
 * <organization uuid>/logo-<stamp>.(png|jpg|webp). The SQL policies pin
 * exactly this shape; an unknown MIME type must fail here instead of
 * silently falling back to a .png name over non-PNG bytes. The uuid must
 * be lowercase, matching the SQL pattern: an uppercase orgId is refused
 * here (and by isLogoPath) rather than signed or swept.
 */
export function logoPath(orgId: string, mimeType: string, stamp: number): string {
  const ext = LOGO_TYPES[mimeType];
  if (!ORG_ID_RE.test(orgId) || !ext || !Number.isSafeInteger(stamp) || stamp <= 0)
    throw new Error("LOGO_PATH_INVALID");
  return `${orgId}/logo-${stamp}.${ext}`;
}

/** True only for this organization's own logo object path, nothing else. */
export function isLogoPath(orgId: string, path: string | null | undefined): path is string {
  if (!path || !ORG_ID_RE.test(orgId)) return false;
  return new RegExp(`^${orgId}/logo-[0-9]{1,20}\\.(png|jpg|webp)$`).test(path);
}

export type LogoObjectEntry = { name: string; created_at: string | null };

/** Orphans younger than this may be a concurrent upload still in flight. */
export const LOGO_ORPHAN_GRACE_MS = 60 * 60 * 1000;

export type LogoOrphanSweepPlan = {
  /** Valid logo objects safe to delete: unreferenced and past the grace window. */
  orphans: string[];
  /**
   * Valid logo objects kept only because created_at is missing or
   * unparseable, so their age cannot be proven. They are reported (never
   * silently skipped forever) for operator review; a future created_at is
   * treated as recent, not invalid.
   */
  skippedInvalidCreatedAt: string[];
};

/**
 * Plans a sweep of an organization's folder listing. Foreign or malformed
 * names are never returned, so the sweep can never delete another
 * organization's (or an unexpected) object. `keepPaths` holds every path
 * known to be referenced — the value re-read from the database plus any
 * path the caller just wrote — so a concurrent upload is never swept.
 */
export function planLogoOrphanSweep(
  orgId: string,
  entries: readonly LogoObjectEntry[],
  keepPaths: readonly (string | null)[],
  now: number = Date.now(),
): LogoOrphanSweepPlan {
  const keep = new Set(keepPaths.filter((path): path is string => Boolean(path)));
  const orphans: string[] = [];
  const skippedInvalidCreatedAt: string[] = [];
  for (const entry of entries) {
    const path = `${orgId}/${entry.name}`;
    if (keep.has(path) || !isLogoPath(orgId, path)) continue;
    const created = entry.created_at ? Date.parse(entry.created_at) : Number.NaN;
    if (!Number.isFinite(created)) {
      if (!skippedInvalidCreatedAt.includes(path)) skippedInvalidCreatedAt.push(path);
      continue;
    }
    if (now - created < LOGO_ORPHAN_GRACE_MS) continue;
    if (!orphans.includes(path)) orphans.push(path);
  }
  return { orphans, skippedInvalidCreatedAt };
}

/**
 * Paths safe to sweep from an organization's folder listing: valid logo
 * objects that are not the referenced one and are older than the grace
 * window. See planLogoOrphanSweep for the full plan including reporting.
 */
export function selectOrphanLogoPaths(
  orgId: string,
  entries: readonly LogoObjectEntry[],
  keepPath: string | null,
  now: number = Date.now(),
): string[] {
  return planLogoOrphanSweep(orgId, entries, [keepPath], now).orphans;
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export type Branding = { primaryColor: string; accentColor: string };

export const DEFAULT_BRANDING: Branding = { primaryColor: "#175c3a", accentColor: "#8a6414" };

/**
 * organization_settings.branding is free-form jsonb in the database, so
 * the web side bounds what it will read or write: a plain object with
 * at most BRANDING_MAX_KEYS keys, and colour values that are exactly
 * #rrggbb (length-checked before the regex, so a megabyte string is
 * refused without scanning it). Anything else falls back to defaults
 * on read and is refused on write (updateBranding). The database-side
 * check constraint is the other team's migration; this is the web
 * boundary, not a claim the column itself is bounded.
 */
export const BRANDING_MAX_KEYS = 16;

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && value.length === 7 && HEX_COLOR_RE.test(value);
}

export function readBranding(value: unknown): Branding {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return { ...DEFAULT_BRANDING };
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).length > BRANDING_MAX_KEYS) return { ...DEFAULT_BRANDING };
  const pick = (key: string, fallback: string) =>
    isHexColor(obj[key]) ? obj[key].toLowerCase() : fallback;
  return {
    primaryColor: pick("primaryColor", DEFAULT_BRANDING.primaryColor),
    accentColor: pick("accentColor", DEFAULT_BRANDING.accentColor),
  };
}

export function validateBranding(branding: Branding): Partial<Record<keyof Branding, string>> {
  const errors: Partial<Record<keyof Branding, string>> = {};
  if (!isHexColor(branding.primaryColor.trim())) errors.primaryColor = "color";
  if (!isHexColor(branding.accentColor.trim())) errors.accentColor = "color";
  return errors;
}
