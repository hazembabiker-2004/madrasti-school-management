// Server-side orphan-logo sweep for idle organizations (SUPA-G3-10).
//
// The in-app sweep only runs when an admin uploads/removes a logo or opens
// the branding page, so an idle organization's orphans can sit until then
// (bounded by the SQL cap of 10 logo objects per organization). This script
// is the schedulable half: an operator runs it on a schedule they control
// (cron, a Supabase scheduled Edge Function invoking it, CI schedule) — it
// is NOT scheduled live by anything in this repository, and no credential
// is stored here: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come from the
// operator's environment at run time only.
//
// Requires SUPABASE_PROJECT_REF (expected project ref) in the
// operator environment too; it is never committed or derived from
// the URL.
//
// Usage:
//   bun scripts/sweep-logo-orphans.ts            # dry-run report (default)
//   bun scripts/sweep-logo-orphans.ts --apply    # delete planned orphans
//   bun scripts/sweep-logo-orphans.ts --org <uuid> [--apply]
//
// Safety: dry-run unless --apply; SUPABASE_URL must be the pinned
// Madrasti project over HTTPS (the service-role key is never sent to
// any other destination); the referenced logo_path is re-read from
// the database per organization immediately before planning and
// always kept; only objects older than the shared grace window are
// planned (planLogoOrphanSweep, the same pure planner the app uses);
// deletion goes through the Storage API, never a direct
// storage.objects row delete, and the reported removals are the ones
// Storage confirms, not the plan. One JSON audit line per organization.

import {
  assertSupabaseProject,
  normalizeExpectedProjectRef,
  projectRefFromUrl,
} from "../src/integrations/supabase/project-guard";
import { planLogoOrphanSweep, type LogoObjectEntry } from "../src/lib/phase5";

const BUCKET = "org-assets";
const ORG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Organization = { id: string; logo_path: string | null };

function fail(message: string): never {
  console.error(`sweep-logo-orphans: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(
    "Usage: bun scripts/sweep-logo-orphans.ts [--apply] [--org <uuid>]\n" +
      "Dry-run by default. Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.",
  );
  process.exit(0);
}
const apply = args.includes("--apply");
const orgFlag = args.indexOf("--org");
const onlyOrg = orgFlag >= 0 ? args[orgFlag + 1] : undefined;
if (orgFlag >= 0 && (!onlyOrg || !ORG_ID_RE.test(onlyOrg))) {
  fail("--org needs a lowercase organization uuid");
}
const unknown = args.filter(
  (arg, index) => arg !== "--apply" && arg !== "--org" && index !== orgFlag + 1,
);
if (unknown.length > 0) fail(`unknown argument(s): ${unknown.join(", ")}`);

const baseUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
const expectedProjectRef = normalizeExpectedProjectRef(process.env["SUPABASE_PROJECT_REF"]);
if (!baseUrl || !serviceKey || !expectedProjectRef) {
  fail(
    "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_PROJECT_REF must be set in the operator environment",
  );
}
// Destination guard (V-03): the service-role key goes only to the
// pinned project over HTTPS, at the bare origin -- no other host,
// scheme, path, query or embedded credentials.
try {
  const parsed = new URL(baseUrl);
  if (
    parsed.protocol !== "https:" ||
    parsed.port !== "" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== "" && parsed.pathname !== "/")
  ) {
    fail("SUPABASE_URL must be the bare https origin of the Madrasti project");
  }
  if (projectRefFromUrl(baseUrl) !== expectedProjectRef) {
    fail("SUPABASE_URL does not point at the expected Madrasti project");
  }
  assertSupabaseProject({
    url: baseUrl,
    key: serviceKey,
    expectedProjectRef,
    allowSecretKey: true,
    production: true,
  });
} catch (error) {
  fail(error instanceof Error ? error.message : "SUPABASE_URL is not a valid URL");
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};

async function fetchJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    // Never follow a redirect with the service-role apikey attached:
    // a 3xx to another origin would leak it (wave333 supply-2).
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path} -> HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

async function listOrganizations(): Promise<Organization[]> {
  if (onlyOrg) {
    return fetchJson<Organization[]>(`/rest/v1/organizations?select=id,logo_path&id=eq.${onlyOrg}`);
  }
  const organizations: Organization[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchJson<Organization[]>(
      `/rest/v1/organizations?select=id,logo_path&order=id&limit=${pageSize}&offset=${offset}`,
    );
    organizations.push(...page);
    if (page.length < pageSize) return organizations;
  }
}

// Paginated listing (wave337 pentest-5): the old single page of 100
// silently truncated larger folders, so orphans past the cap were
// never planned and the sweep reported clean. Pages are walked by
// offset in stable name order until a short page, duplicates across
// pages (a concurrent insert shifting offsets) are de-duplicated,
// and a hard cap fails the organization closed instead of planning
// from a partial listing.
const LOGO_PAGE_SIZE = 100;
const LOGO_LIST_CAP = 1000;
async function listLogoObjects(orgId: string): Promise<LogoObjectEntry[]> {
  const byName = new Map<string, LogoObjectEntry>();
  for (let offset = 0; ; offset += LOGO_PAGE_SIZE) {
    const entries = await fetchJson<{ name: string; created_at: string | null }[]>(
      `/storage/v1/object/list/${BUCKET}`,
      {
        method: "POST",
        body: JSON.stringify({
          prefix: orgId,
          limit: LOGO_PAGE_SIZE,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      },
    );
    if (!Array.isArray(entries)) throw new Error("storage list returned no array");
    for (const entry of entries) {
      // A name is one path segment; anything else is not planned.
      if (
        typeof entry.name !== "string" ||
        entry.name.includes("/") ||
        entry.name.includes("\\") ||
        entry.name === "." ||
        entry.name === ".." ||
        entry.name === ""
      )
        throw new Error("storage list returned an invalid object name; refusing to plan");
      if (!byName.has(entry.name))
        byName.set(entry.name, { name: entry.name, created_at: entry.created_at });
    }
    if (byName.size > LOGO_LIST_CAP)
      throw new Error(`logo folder exceeds ${LOGO_LIST_CAP} objects; refusing partial sweep`);
    if (entries.length < LOGO_PAGE_SIZE) return [...byName.values()];
  }
}

async function currentLogoPath(orgId: string): Promise<string | null> {
  const rows = await fetchJson<Organization[]>(
    `/rest/v1/organizations?select=id,logo_path&id=eq.${orgId}`,
  );
  if (rows.length !== 1) throw new Error(`organization ${orgId} not found on re-read`);
  return rows[0]?.logo_path ?? null;
}

/** Deletes and returns the paths Storage actually confirms removed. */
async function removeObjects(paths: string[]): Promise<string[]> {
  const removed = await fetchJson<{ name?: unknown }[]>(`/storage/v1/object/${BUCKET}`, {
    method: "DELETE",
    body: JSON.stringify({ prefixes: paths }),
  });
  if (!Array.isArray(removed)) throw new Error("Storage delete returned no removal list");
  const confirmed = new Set(
    removed.map((entry) => entry.name).filter((name): name is string => typeof name === "string"),
  );
  return paths.filter((path) => confirmed.has(path));
}

let failures = 0;
for (const organization of await listOrganizations()) {
  if (!ORG_ID_RE.test(organization.id)) {
    failures += 1;
    console.log(JSON.stringify({ org: organization.id, error: "malformed organization id" }));
    continue;
  }
  try {
    const entries = await listLogoObjects(organization.id);
    // Re-read the referenced logo_path immediately before planning:
    // the listing-time value may already be stale (V-03).
    const logoPath = await currentLogoPath(organization.id);
    const plan = planLogoOrphanSweep(organization.id, entries, [logoPath]);
    let removed: string[] = [];
    let unconfirmed: string[] = [];
    if (apply && plan.orphans.length > 0) {
      // Race guard (pentest-5): re-read the referenced logo_path
      // again immediately before deleting. If it changed since
      // planning — in particular if it now references a planned
      // orphan — abort this organization rather than delete the
      // live logo; the next scheduled run re-plans from fresh state.
      const logoPathNow = await currentLogoPath(organization.id);
      if (logoPathNow !== logoPath || (logoPathNow && plan.orphans.includes(logoPathNow))) {
        throw new Error("referenced logo_path changed during sweep; aborting organization");
      }
      removed = await removeObjects(plan.orphans);
      unconfirmed = plan.orphans.filter((path) => !removed.includes(path));
      if (unconfirmed.length > 0) failures += 1;
    }
    console.log(
      JSON.stringify({
        org: organization.id,
        dryRun: !apply,
        candidates: plan.orphans,
        removed,
        ...(unconfirmed.length > 0 ? { unconfirmed } : {}),
        skippedInvalidCreatedAt: plan.skippedInvalidCreatedAt,
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(
      JSON.stringify({
        org: organization.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
process.exit(failures > 0 ? 1 : 0);
