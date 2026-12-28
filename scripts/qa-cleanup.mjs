// Operator-only cleanup of QA seed data (g28-06/g28-07): removes the
// QA300- organizations, their org-assets objects, and the QA Auth
// accounts so a live QA run leaves zero residue. Design and the
// RPC-vs-script decision are documented in docs/qa-cleanup.md.
//
// This is deliberately NOT an RPC and NOT reachable from the app: a
// public delete-organization function would permanently widen the
// attack surface for a one-off operational need. This script runs
// only in an operator environment that already holds the service
// credential, and it is dry-run by default.
//
// Usage:
//   node scripts/qa-cleanup.mjs --manifest qa-seed.json
//       Dry-run: verify + count + print the plan and the exact
//       confirmation token. Zero writes.
//   QA_CLEANUP_AUTHORIZED=yes node scripts/qa-cleanup.mjs \
//     --manifest qa-seed.json --apply \
//     --confirm <token> --confirm-again <token>
//       Apply: re-verify everything, then delete storage objects,
//       organizations (FK cascade), user mirrors/devices/activity,
//       and finally the Auth accounts via the Auth Admin API.
//
// Safety contract (fail closed on any deviation):
//   * The manifest is the seed record: every organization name must
//     start with "QA300-", every slug with "qa300-", every Auth
//     email local part with "qa300-". Anything else is refused
//     before any network call.
//   * Live state must match the manifest exactly: no extra QA300-
//     organization or qa300- Auth account outside the manifest, no
//     non-manifest member inside a QA organization (a pending invite
//     counts: organization_memberships.user_id is nullable and
//     invite_email is not, so every membership row's invite_email
//     must be a manifest account's email), no manifest user holding
//     a membership or platform role elsewhere. Every REST list is
//     paginated to its exact count, so a server row cap cannot hide
//     a row from the containment proof.
//   * The operator freezes QA activity for the whole run (no logins,
//     invites, memberships or data entry from dry-run to apply end;
//     docs/qa-cleanup.md), and containment is re-verified
//     immediately before the organization cascade delete, so state
//     that changed after the first check aborts instead of being
//     swept.
//   * SUPABASE_URL must be the expected Madrasti project (the ref in
//     the operator's SUPABASE_PROJECT_REF, never committed) over HTTPS at
//     the bare origin with no non-default port, redirects are
//     refused (the apikey header is not stripped cross-origin by
//     fetch), and the service key comes only from the operator
//     environment and is never logged. Error messages never echo
//     manifest or response contents.
//   * Apply needs three independent signals: --apply, the
//     manifest-bound confirmation token typed twice, and
//     QA_CLEANUP_AUTHORIZED=yes in the operator environment (set
//     only under a documented owner GO; see docs/qa-cleanup.md).
//   * Counts are taken before and after; the run fails unless the
//     after-state is exactly zero residue. Platform-level audit rows
//     referencing QA ids are counted and reported, never deleted:
//     a non-zero audit residue fails the run as a documented
//     exception for the operator to disposition.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Expected project ref comes only from the operator environment
// (SUPABASE_PROJECT_REF), never from this repository (owner order
// 2026-12-28) and never derived from SUPABASE_URL. Missing or
// malformed fails closed before any network call. This script is
// plain Node and cannot import the TypeScript guard, so the shape
// check is duplicated here and pinned by gates.test.mjs.
export function resolveExpectedProjectRef(env) {
  const ref = env?.["SUPABASE_PROJECT_REF"]?.trim().toLowerCase();
  return ref && /^[a-z0-9]{20}$/.test(ref) ? ref : null;
}

export const QA_NAME_PREFIX = "QA300-";
export const QA_SLUG_PREFIX = "qa300-";
export const QA_EMAIL_PREFIX = "qa300-";

// Seed-plan caps (g28-06: 2 organizations, 12 QA accounts, 1 logo
// each). Headroom is deliberate but bounded: beyond this, the live
// state no longer resembles the documented seed and the run refuses.
export const MAX_ORGANIZATIONS = 4;
export const MAX_AUTH_USERS = 32;
export const MAX_STORAGE_OBJECTS = 1000;

const BUCKET = "org-assets";

// Storage path segment validation (wave337 pentest-5): a listing
// entry name is server-supplied text. If it could contain "/" or
// "..", the composed path `${orgId}/${name}` would still pass a
// startsWith(orgId + "/") check while the delete prefix resolved
// into another organization's folder. Every segment must therefore
// be a single plain segment, and the full path is re-validated
// segment by segment before any deletion.
const STORAGE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export function isValidStorageSegment(segment) {
  return (
    typeof segment === "string" &&
    segment.length > 0 &&
    segment.length <= 255 &&
    segment !== "." &&
    segment !== ".." &&
    !segment.includes("/") &&
    !segment.includes("\\") &&
    STORAGE_SEGMENT_RE.test(segment)
  );
}
export function validateStoragePath(path, orgIds) {
  if (typeof path !== "string" || path.startsWith("/") || path.includes("\\")) return false;
  const segments = path.split("/");
  if (segments.length < 2 || segments.length > 10) return false;
  if (!orgIds.includes(segments[0])) return false;
  return segments.every(isValidStorageSegment);
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Tables counted by organization_id before/after as cascade proof.
// Every FK to organizations is ON DELETE CASCADE (50/50 references
// in supabase/migrations), so these must all read zero afterwards.
const ORG_SCOPED_COUNT_TABLES = [
  "branches",
  "departments",
  "organization_memberships",
  "roles",
  "subscriptions",
  "students",
  "student_invoices",
  "audit_logs",
  "activity_logs",
];

/**
 * Validate the seed manifest shape and the QA300- naming contract.
 * Returns a list of human-readable errors; empty means valid.
 * Pure: no I/O, so gates.test.mjs can prove every refusal.
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["manifest must be a JSON object with organizations and authUsers arrays"];
  }
  const organizations = manifest.organizations;
  const authUsers = manifest.authUsers;
  if (!Array.isArray(organizations) || organizations.length === 0) {
    errors.push("manifest.organizations must be a non-empty array");
  } else if (organizations.length > MAX_ORGANIZATIONS) {
    errors.push(
      `manifest.organizations has ${organizations.length} entries, cap is ${MAX_ORGANIZATIONS}`,
    );
  }
  if (!Array.isArray(authUsers)) {
    errors.push("manifest.authUsers must be an array");
  } else if (authUsers.length > MAX_AUTH_USERS) {
    errors.push(`manifest.authUsers has ${authUsers.length} entries, cap is ${MAX_AUTH_USERS}`);
  }
  if (errors.length > 0) return errors;

  const seen = new Set();
  for (const org of organizations) {
    if (!org || typeof org !== "object") {
      errors.push("each organization must be an object with id, name and slug");
      continue;
    }
    // Error messages never echo manifest values: if the operator
    // points --manifest at the wrong file, its contents (possibly
    // secrets) must not land in logs.
    if (typeof org.id !== "string" || !UUID_RE.test(org.id)) {
      errors.push("organization id is not a lowercase uuid");
    } else if (seen.has(org.id)) {
      errors.push("duplicate id in manifest");
    } else {
      seen.add(org.id);
    }
    if (
      typeof org.name !== "string" ||
      !org.name.startsWith(QA_NAME_PREFIX) ||
      org.name !== org.name.trim()
    ) {
      errors.push(
        `organization name must start with ${QA_NAME_PREFIX} (refusing non-QA organization)`,
      );
    }
    if (typeof org.slug !== "string" || !/^qa300-[a-z0-9][a-z0-9-]*$/.test(org.slug)) {
      errors.push(
        `organization slug must start with ${QA_SLUG_PREFIX} (refusing non-QA organization)`,
      );
    }
  }
  for (const user of authUsers) {
    if (!user || typeof user !== "object") {
      errors.push("each auth user must be an object with id and email");
      continue;
    }
    if (typeof user.id !== "string" || !UUID_RE.test(user.id)) {
      errors.push("auth user id is not a lowercase uuid");
    } else if (seen.has(user.id)) {
      errors.push("duplicate id in manifest");
    } else {
      seen.add(user.id);
    }
    // One @, no whitespace, a dotted domain, and a non-empty suffix
    // after the prefix: "qa300-@", "qa300-x@@…" and padded values
    // are refused here instead of relying on live-email equality.
    if (
      typeof user.email !== "string" ||
      !/^qa300-[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(user.email) ||
      user.email.includes("..")
    ) {
      errors.push(
        `auth user email local part must start with ${QA_EMAIL_PREFIX} (refusing non-QA account)`,
      );
    }
  }
  return errors;
}

/**
 * Confirmation token bound to the exact manifest contents: swapping
 * or editing the manifest after the dry-run invalidates a token the
 * operator copied from it.
 */
export function confirmationToken(manifest) {
  const canonical = JSON.stringify({
    organizations: [...manifest.organizations]
      .map((org) => ({ id: org.id, name: org.name, slug: org.slug }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    authUsers: [...manifest.authUsers]
      .map((user) => ({ id: user.id, email: user.email.toLowerCase() }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
  const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 12);
  return (
    `QA300-DELETE-${manifest.organizations.length}-ORGS-` +
    `${manifest.authUsers.length}-USERS-${digest}`
  );
}

/** Parse CLI arguments. Returns { args, errors }. Pure. */
export function parseArgs(argv) {
  const args = { manifest: undefined, apply: false, confirm: undefined, confirmAgain: undefined };
  const errors = [];
  const seenFlags = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (
      arg === "--apply" ||
      arg === "--manifest" ||
      arg === "--confirm" ||
      arg === "--confirm-again"
    ) {
      // A repeated flag is ambiguous (last-wins could swap the
      // manifest after the operator reviewed the first one): refuse.
      if (seenFlags.has(arg)) errors.push(`duplicate argument: ${arg}`);
      seenFlags.add(arg);
    }
    if (arg === "--apply") {
      args.apply = true;
    } else if (arg === "--manifest" || arg === "--confirm" || arg === "--confirm-again") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        errors.push(`${arg} needs a value`);
      } else {
        i += 1;
        if (arg === "--manifest" && args.manifest === undefined) args.manifest = value;
        if (arg === "--confirm" && args.confirm === undefined) args.confirm = value;
        if (arg === "--confirm-again" && args.confirmAgain === undefined) args.confirmAgain = value;
      }
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else {
      // Value not echoed: a mistyped secret on the command line must
      // not be copied into logs.
      errors.push("unknown argument (value not echoed)");
    }
  }
  if (!args.help && !args.manifest) errors.push("--manifest <seed-record.json> is required");
  return { args, errors };
}

/**
 * Decide dry-run vs apply from manifest + args + environment.
 * Dry-run is the default; apply requires --apply, the exact token
 * twice, and QA_CLEANUP_AUTHORIZED=yes. Pure.
 */
export function planCleanup(manifest, args, env) {
  const errors = validateManifest(manifest);
  if (errors.length > 0) return { mode: "refused", errors, token: undefined };
  const token = confirmationToken(manifest);
  if (!args.apply) {
    if (args.confirm !== undefined || args.confirmAgain !== undefined) {
      return {
        mode: "refused",
        errors: ["--confirm/--confirm-again without --apply; refusing ambiguous invocation"],
        token,
      };
    }
    return { mode: "dry-run", errors: [], token };
  }
  if (env.QA_CLEANUP_AUTHORIZED !== "yes") {
    errors.push(
      "apply requires QA_CLEANUP_AUTHORIZED=yes in the operator environment " +
        "(set only under a documented owner GO; see docs/qa-cleanup.md)",
    );
  }
  if (args.confirm !== token) {
    errors.push("--confirm does not match the manifest-bound token from the dry-run");
  }
  if (args.confirmAgain !== token) {
    errors.push("--confirm-again does not match the manifest-bound token from the dry-run");
  }
  return { mode: errors.length > 0 ? "refused" : "apply", errors, token };
}

/**
 * Membership containment for rows inside the QA organizations.
 * organization_memberships.user_id is nullable (pending invite) while
 * invite_email is NOT NULL, so checking user_id alone is blind to an
 * invite addressed to a real person, which the organization cascade
 * would then delete silently. Every row must therefore carry the
 * invite_email of a manifest account, and a linked user_id must be
 * that same account. Messages carry ids only, never email values.
 * Pure.
 */
export function membershipDeviations(rows, manifest) {
  const emailById = new Map(manifest.authUsers.map((user) => [user.id, user.email.toLowerCase()]));
  const manifestEmails = new Set(emailById.values());
  const deviations = [];
  for (const row of rows) {
    const inviteEmail = typeof row.invite_email === "string" ? row.invite_email.toLowerCase() : "";
    if (!manifestEmails.has(inviteEmail)) {
      deviations.push(
        `membership in QA organization ${row.organization_id} carries an invite_email ` +
          "that is not a manifest account (pending invite outside the seed?)",
      );
    }
    if (row.user_id !== null && row.user_id !== undefined) {
      if (!emailById.has(row.user_id)) {
        deviations.push(
          `non-manifest user ${row.user_id} is a member of QA organization ${row.organization_id}`,
        );
      } else if (emailById.get(row.user_id) !== inviteEmail) {
        deviations.push(
          `membership of manifest user ${row.user_id} in QA organization ` +
            `${row.organization_id} carries a different invite_email than the manifest`,
        );
      }
    }
  }
  return deviations;
}

/**
 * Collect every row of a paginated list, driven by the exact total
 * (PostgREST Content-Range), not by page fullness: a server row cap
 * below the requested page size returns short pages, and stopping at
 * the first short page would silently truncate the containment
 * proof. A total that changes mid-scan means concurrent writes
 * (freeze violated) and fails closed, as do an empty page before
 * the total and a total beyond the scan cap.
 * fetchPage(offset, limit) resolves to { rows, total }.
 */
export async function collectPages(fetchPage, pageSize = 1000, maxRows = 100000) {
  const rows = [];
  let expectedTotal;
  for (;;) {
    const { rows: page, total } = await fetchPage(rows.length, pageSize);
    if (!Array.isArray(page) || !Number.isInteger(total) || total < 0) {
      throw new Error("paginated list returned an unreadable page or total");
    }
    if (total > maxRows) {
      throw new Error(`paginated list total ${total} exceeds the scan cap of ${maxRows}; refusing`);
    }
    if (expectedTotal === undefined) {
      expectedTotal = total;
    } else if (total !== expectedTotal) {
      throw new Error(
        "row count changed while paging (concurrent writes during cleanup?); refusing",
      );
    }
    if (page.length === 0 && rows.length < total) {
      throw new Error("paginated list returned an empty page before its exact total; refusing");
    }
    rows.push(...page);
    if (rows.length >= total) break;
  }
  if (rows.length !== expectedTotal) {
    throw new Error("paginated list returned more rows than its exact total; refusing");
  }
  return rows;
}

/**
 * Destination guard: the service key goes only to the pinned
 * Madrasti project, bare https origin, no non-default port (an
 * explicit :443 normalizes away and is the same origin). Returns an
 * error message or null. Pure.
 */
export function validateDestination(url, expectedProjectRef) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "SUPABASE_URL is not a valid URL";
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.port !== "" ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== "" && parsed.pathname !== "/")
  ) {
    return "SUPABASE_URL must be the bare https origin of the Madrasti project";
  }
  const expected = resolveExpectedProjectRef({ SUPABASE_PROJECT_REF: expectedProjectRef });
  if (!expected) {
    return "SUPABASE_PROJECT_REF must be set in the operator environment";
  }
  const ref = /^([a-z0-9]{20})\.supabase\.co$/.exec(parsed.hostname.toLowerCase())?.[1] ?? null;
  if (ref !== expected) {
    return "SUPABASE_URL does not point at the expected Madrasti project";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Operator execution (only when run directly; importing this module in
// gates.test.mjs must not touch the network or the environment).
// ---------------------------------------------------------------------------

function fail(message) {
  console.error(`qa-cleanup: ${message}`);
  process.exit(2);
}

async function main() {
  const { args, errors: argErrors } = parseArgs(process.argv.slice(2));
  // Argument errors win over --help: a mistyped invocation must not
  // look like a clean help exit.
  if (argErrors.length > 0) fail(argErrors.join("; "));
  if (args.help) {
    console.log(
      "Usage: node scripts/qa-cleanup.mjs --manifest <seed-record.json> [--apply " +
        "--confirm <token> --confirm-again <token>]\n" +
        "Dry-run by default. Apply also requires QA_CLEANUP_AUTHORIZED=yes and " +
        "SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY in the operator environment. " +
        "See docs/qa-cleanup.md.",
    );
    return;
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(args.manifest, "utf8"));
  } catch (error) {
    // No parser message: JSON.parse errors quote a snippet of the
    // input, and a wrong --manifest path could point at a secrets
    // file. The fs error code (ENOENT…) is safe and enough.
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    fail(`cannot read manifest: ${code ? `unreadable file (${code})` : "invalid JSON"}`);
  }
  const plan = planCleanup(manifest, args, process.env);
  if (plan.mode === "refused") fail(plan.errors.join("; "));
  const apply = plan.mode === "apply";

  const baseUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
  const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!baseUrl || !serviceKey) {
    fail("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in the operator environment");
  }
  // Destination guard, same contract as sweep-logo-orphans.ts: the
  // service key goes only to the expected project (operator env
  // SUPABASE_PROJECT_REF), bare https origin, no non-default port.
  const expectedProjectRef = resolveExpectedProjectRef(process.env);
  const destinationError = validateDestination(baseUrl, expectedProjectRef);
  if (destinationError) fail(destinationError);
  if (serviceKey.startsWith("sb_publishable_")) {
    fail("SUPABASE_SERVICE_ROLE_KEY holds a publishable key; the service credential is required");
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
  async function request(path, init = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      // Redirects are refused, never followed: fetch strips
      // Authorization cross-origin but not the custom apikey
      // header, so a redirect from the pinned host could leak the
      // service key to another origin.
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    if (!response.ok) {
      // Status only: response bodies can echo request details and
      // must never carry the credential into operator logs.
      throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} -> HTTP ${response.status}`);
    }
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      // No parser message: it quotes a snippet of the body.
      throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} -> unreadable response body`);
    }
  }
  // Every REST list goes through here: stable id order plus Range
  // paging driven by the exact Content-Range total (collectPages),
  // so no server row cap can truncate a containment query.
  async function requestAll(path) {
    const separator = path.includes("?") ? "&" : "?";
    return collectPages(async (offset, limit) => {
      const response = await fetch(`${baseUrl}${path}${separator}order=id.asc`, {
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          ...headers,
          Prefer: "count=exact",
          Range: `${offset}-${offset + limit - 1}`,
        },
      });
      if (!response.ok) {
        throw new Error(`GET ${path.split("?")[0]} -> HTTP ${response.status}`);
      }
      const total = Number((response.headers.get("content-range") ?? "").split("/")[1]);
      let rows;
      try {
        rows = JSON.parse(await response.text());
      } catch {
        throw new Error(`GET ${path.split("?")[0]} -> unreadable response body`);
      }
      return { rows, total };
    });
  }
  async function countRows(table, filter) {
    const response = await fetch(`${baseUrl}/rest/v1/${table}?select=id&${filter}`, {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { ...headers, Prefer: "count=exact", Range: "0-0" },
    });
    if (!response.ok) throw new Error(`count ${table} -> HTTP ${response.status}`);
    const range = response.headers.get("content-range") ?? "";
    const total = Number(range.split("/")[1]);
    if (!Number.isInteger(total) || total < 0) {
      throw new Error(`count ${table}: unreadable content-range`);
    }
    return total;
  }
  const inList = (ids) => `in.(${ids.join(",")})`;

  const orgIds = manifest.organizations.map((org) => org.id);
  const userIds = manifest.authUsers.map((user) => user.id);
  const deviations = [];
  const deviate = (message) => deviations.push(message);

  // Containment queries, shared by the initial verification and the
  // re-verification immediately before the organization cascade
  // (TOCTOU: state that changed after the first check must abort
  // the delete, not be swept by it). All lists paginate to their
  // exact total via requestAll.
  async function qaOrgOutsideDeviations() {
    const byName = await requestAll(
      `/rest/v1/organizations?select=id&name=like.${encodeURIComponent(`${QA_NAME_PREFIX}*`)}`,
    );
    const bySlug = await requestAll(
      `/rest/v1/organizations?select=id&slug=like.${encodeURIComponent(`${QA_SLUG_PREFIX}*`)}`,
    );
    const found = [];
    for (const row of [...byName, ...bySlug]) {
      if (!orgIds.includes(row.id)) {
        found.push(`QA-prefixed organization outside the manifest: ${row.id}`);
      }
    }
    return found;
  }
  async function membershipContainmentDeviations() {
    const found = [];
    const memberships = await requestAll(
      `/rest/v1/organization_memberships?select=id,organization_id,user_id,invite_email,status` +
        `&organization_id=${inList(orgIds)}`,
    );
    found.push(...membershipDeviations(memberships, manifest));
    if (userIds.length > 0) {
      const userMemberships = await requestAll(
        `/rest/v1/organization_memberships?select=id,organization_id,user_id&user_id=${inList(userIds)}`,
      );
      for (const row of userMemberships) {
        if (!orgIds.includes(row.organization_id)) {
          found.push(
            `manifest user ${row.user_id} holds a membership outside the QA organizations`,
          );
        }
      }
      const platformRoles = await requestAll(
        `/rest/v1/user_roles?select=id,user_id&organization_id=is.null&user_id=${inList(userIds)}`,
      );
      if (platformRoles.length > 0) {
        found.push("a manifest user holds a platform role; refusing to delete a platform account");
      }
    }
    return found;
  }
  async function fetchAuthUsers() {
    const users = [];
    for (let page = 1; ; page += 1) {
      const body = await request(`/auth/v1/admin/users?page=${page}&per_page=1000`);
      const batch = body?.users ?? [];
      users.push(...batch);
      if (users.length > 10000) throw new Error("auth user count exceeds the scan cap; refusing");
      if (batch.length < 1000) break;
    }
    return users;
  }
  function authOutsideDeviations(users) {
    const found = [];
    for (const user of users) {
      const localPart = (user.email ?? "").split("@")[0]?.toLowerCase() ?? "";
      if (localPart.startsWith(QA_EMAIL_PREFIX) && !userIds.includes(user.id)) {
        found.push(`qa300- auth account outside the manifest: ${user.id}`);
      }
    }
    return found;
  }

  // ---- Verify live state against the manifest (read-only) ---------------
  const liveOrgs = await requestAll(
    `/rest/v1/organizations?select=id,name,slug,status&id=${inList(orgIds)}`,
  );
  const liveOrgById = new Map(liveOrgs.map((org) => [org.id, org]));
  const absentOrgs = [];
  for (const org of manifest.organizations) {
    const live = liveOrgById.get(org.id);
    if (!live) {
      absentOrgs.push(org.id);
      continue;
    }
    if (live.name !== org.name || live.slug !== org.slug) {
      deviate(
        `organization ${org.id} live name/slug differ from the manifest ` +
          `(live name prefix ok: ${live.name.startsWith(QA_NAME_PREFIX)}, ` +
          `live slug prefix ok: ${live.slug.startsWith(QA_SLUG_PREFIX)})`,
      );
    }
  }
  // No QA organization outside the manifest: seed drift or a second
  // seed run must be dispositioned by the operator, not swept silently.
  for (const message of await qaOrgOutsideDeviations()) deviate(message);

  // Membership containment, pending invites included: a QA
  // organization must contain only manifest accounts (by user_id
  // and by invite_email), and manifest users must hold nothing
  // outside it.
  for (const message of await membershipContainmentDeviations()) deviate(message);

  // Auth accounts via the Admin API (list is read-only).
  const authUsers = await fetchAuthUsers();
  const authById = new Map(authUsers.map((user) => [user.id, user]));
  const absentUsers = [];
  for (const user of manifest.authUsers) {
    const live = authById.get(user.id);
    if (!live) {
      absentUsers.push(user.id);
      continue;
    }
    if ((live.email ?? "").toLowerCase() !== user.email.toLowerCase()) {
      deviate(`auth user ${user.id} live email differs from the manifest`);
    }
  }
  for (const message of authOutsideDeviations(authUsers)) deviate(message);

  // Storage objects under each QA organization folder, recursively.
  async function listStorage(prefix, depth) {
    if (depth > 8) throw new Error(`storage listing too deep under ${prefix}`);
    const paths = [];
    for (let offset = 0; ; offset += 1000) {
      const entries = await request(`/storage/v1/object/list/${BUCKET}`, {
        method: "POST",
        body: JSON.stringify({
          prefix,
          limit: 1000,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      });
      for (const entry of entries) {
        if (!isValidStorageSegment(entry.name))
          throw new Error("storage listing returned an invalid path segment; refusing");
        const path = `${prefix}/${entry.name}`;
        if (entry.id === null || entry.id === undefined) {
          paths.push(...(await listStorage(path, depth + 1)));
        } else {
          paths.push(path);
        }
      }
      if (entries.length < 1000) break;
    }
    return paths;
  }
  const storagePaths = [];
  for (const orgId of orgIds) storagePaths.push(...(await listStorage(orgId, 0)));
  if (storagePaths.length > MAX_STORAGE_OBJECTS) {
    deviate(
      `${storagePaths.length} storage objects exceed the cap of ${MAX_STORAGE_OBJECTS}; ` +
        "live state does not resemble the documented seed",
    );
  }
  for (const path of storagePaths) {
    if (!validateStoragePath(path, orgIds)) {
      deviate("storage object outside QA organization folders or with an invalid segment");
    }
  }

  // ---- Counts before -----------------------------------------------------
  const countsBefore = {
    organizationsInManifestPresent: liveOrgs.length,
    authUsersTotal: authUsers.length,
    authUsersInManifestPresent: manifest.authUsers.length - absentUsers.length,
    storageObjects: storagePaths.length,
    userAccounts: userIds.length ? await countRows("user_accounts", `id=${inList(userIds)}`) : 0,
    devices: userIds.length ? await countRows("devices", `user_id=${inList(userIds)}`) : 0,
    // Organization-less activity is deleted in the user-mirrors
    // stage; count it before and after like devices so the
    // zero-residue claim covers it too.
    activityLogsWithoutOrganization: userIds.length
      ? await countRows("activity_logs", `organization_id=is.null&user_id=${inList(userIds)}`)
      : 0,
    orgScoped: {},
  };
  for (const table of ORG_SCOPED_COUNT_TABLES) {
    countsBefore.orgScoped[table] = await countRows(table, `organization_id=${inList(orgIds)}`);
  }

  if (!apply && (absentOrgs.length > 0 || absentUsers.length > 0)) {
    deviate(
      `manifest entries already absent live (organizations: ${absentOrgs.length}, ` +
        `auth users: ${absentUsers.length}); the seed record does not match live state`,
    );
  }
  if (deviations.length > 0) {
    console.log(JSON.stringify({ dryRun: !apply, deviations, countsBefore }, null, 2));
    fail(`${deviations.length} deviation(s); refusing to ${apply ? "apply" : "plan"} cleanup`);
  }

  if (!apply) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          projectRef: expectedProjectRef,
          organizations: manifest.organizations.map((org) => ({
            id: org.id,
            name: org.name,
            slug: org.slug,
          })),
          authUserIds: userIds,
          storageObjects: storagePaths,
          countsBefore,
          confirmationToken: plan.token,
          next:
            "Re-run with --apply --confirm <token> --confirm-again <token> and " +
            "QA_CLEANUP_AUTHORIZED=yes under a documented owner GO (docs/qa-cleanup.md).",
        },
        null,
        2,
      ),
    );
    return;
  }

  // ---- Apply: storage, organizations (cascade), mirrors, Auth ----------
  // Every step verifies its own effect; a failure stops the run with
  // the completed stages reported. Re-running apply with the same
  // manifest/token resumes: absent entries are treated as done.
  const completed = [];
  try {
    if (storagePaths.length > 0) {
      const removed = await request(`/storage/v1/object/${BUCKET}`, {
        method: "DELETE",
        body: JSON.stringify({ prefixes: storagePaths }),
      });
      const confirmed = new Set(
        (Array.isArray(removed) ? removed : [])
          .map((entry) => entry.name)
          .filter((name) => typeof name === "string"),
      );
      const unconfirmed = storagePaths.filter((path) => !confirmed.has(path));
      if (unconfirmed.length > 0) {
        throw new Error(`storage delete unconfirmed for ${unconfirmed.length} object(s)`);
      }
    }
    completed.push("storage");

    // TOCTOU re-verification immediately before the irreversible
    // organization cascade: the freeze (docs/qa-cleanup.md) is the
    // operator's duty, but anything that still changed since the
    // first verification — a new invite or member, a QA
    // organization/account outside the manifest, a fresh storage
    // object — aborts here instead of being cascade-deleted or
    // orphaned. Re-running apply resumes after disposition.
    const recheck = [
      ...(await qaOrgOutsideDeviations()),
      ...(await membershipContainmentDeviations()),
      ...authOutsideDeviations(await fetchAuthUsers()),
    ];
    const storageNow = [];
    for (const orgId of orgIds) storageNow.push(...(await listStorage(orgId, 0)));
    if (storageNow.length > 0) {
      recheck.push(
        `${storageNow.length} storage object(s) present after the storage stage ` +
          "(appeared during cleanup?)",
      );
    }
    if (recheck.length > 0) {
      throw new Error(
        `containment changed before organization delete; refusing: ${recheck.join("; ")}`,
      );
    }
    completed.push("containment-recheck");

    for (const org of manifest.organizations) {
      if (absentOrgs.includes(org.id)) continue;
      const deleted = await request(`/rest/v1/organizations?id=eq.${org.id}`, {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
      });
      if (!Array.isArray(deleted) || deleted.length !== 1 || deleted[0].id !== org.id) {
        throw new Error(`organization delete did not confirm exactly one row: ${org.id}`);
      }
    }
    completed.push("organizations");

    // Residue the org cascade cannot reach: device rows and
    // organization-less activity keyed by user, and the user_accounts
    // mirror (plain uuid, no FK to auth.users or organizations).
    if (userIds.length > 0) {
      await request(`/rest/v1/devices?user_id=${inList(userIds)}`, { method: "DELETE" });
      await request(`/rest/v1/activity_logs?organization_id=is.null&user_id=${inList(userIds)}`, {
        method: "DELETE",
      });
      await request(`/rest/v1/user_accounts?id=${inList(userIds)}`, { method: "DELETE" });
    }
    completed.push("user-mirrors");

    for (const user of manifest.authUsers) {
      if (absentUsers.includes(user.id)) continue;
      await request(`/auth/v1/admin/users/${user.id}`, { method: "DELETE" });
    }
    completed.push("auth-users");
  } catch (error) {
    console.log(JSON.stringify({ dryRun: false, completed, countsBefore }, null, 2));
    fail(
      `apply stopped after [${completed.join(", ")}]: ` +
        `${error instanceof Error ? error.message : String(error)}; ` +
        "re-run apply with the same manifest/token to resume",
    );
  }

  // ---- Counts after: exactly zero residue or the run fails ---------------
  const remainingOrgs = await requestAll(`/rest/v1/organizations?select=id&id=${inList(orgIds)}`);
  const remainingQaByName = await requestAll(
    `/rest/v1/organizations?select=id&name=like.${encodeURIComponent(`${QA_NAME_PREFIX}*`)}`,
  );
  const remainingQaBySlug = await requestAll(
    `/rest/v1/organizations?select=id&slug=like.${encodeURIComponent(`${QA_SLUG_PREFIX}*`)}`,
  );
  const remainingQaOrgs = [
    ...new Map([...remainingQaByName, ...remainingQaBySlug].map((row) => [row.id, row])).values(),
  ];
  const remainingStorage = [];
  for (const orgId of orgIds) remainingStorage.push(...(await listStorage(orgId, 0)));
  const authAfter = await fetchAuthUsers();
  const countsAfter = {
    organizationsInManifestPresent: remainingOrgs.length,
    qaPrefixedOrganizations: remainingQaOrgs.length,
    authUsersTotal: authAfter.length,
    authUsersInManifestPresent: authAfter.filter((user) => userIds.includes(user.id)).length,
    storageObjects: remainingStorage.length,
    userAccounts: userIds.length ? await countRows("user_accounts", `id=${inList(userIds)}`) : 0,
    devices: userIds.length ? await countRows("devices", `user_id=${inList(userIds)}`) : 0,
    activityLogsWithoutOrganization: userIds.length
      ? await countRows("activity_logs", `organization_id=is.null&user_id=${inList(userIds)}`)
      : 0,
    orgScoped: {},
  };
  for (const table of ORG_SCOPED_COUNT_TABLES) {
    countsAfter.orgScoped[table] = await countRows(table, `organization_id=${inList(orgIds)}`);
  }
  // Audit trail integrity: platform-level rows (organization_id null)
  // referencing QA actors/entities survive by design and are never
  // deleted here; org-scoped rows cascade with the organization.
  let auditResidue = 0;
  if (userIds.length > 0) {
    auditResidue += await countRows(
      "audit_logs",
      `organization_id=is.null&actor_user_id=${inList(userIds)}`,
    );
  }
  auditResidue += await countRows(
    "audit_logs",
    `organization_id=is.null&entity_id=${inList(orgIds)}`,
  );

  const expectedAuthTotal = countsBefore.authUsersTotal - countsBefore.authUsersInManifestPresent;
  const problems = [];
  if (countsAfter.organizationsInManifestPresent !== 0) problems.push("QA organizations remain");
  if (countsAfter.qaPrefixedOrganizations !== 0) problems.push("QA-prefixed organizations remain");
  if (countsAfter.storageObjects !== 0) problems.push("storage objects remain");
  if (countsAfter.authUsersInManifestPresent !== 0) problems.push("QA auth accounts remain");
  if (countsAfter.authUsersTotal !== expectedAuthTotal) {
    problems.push(
      `auth total ${countsAfter.authUsersTotal} != expected ${expectedAuthTotal} ` +
        "(concurrent account change during cleanup?)",
    );
  }
  if (countsAfter.userAccounts !== 0) problems.push("user_accounts mirrors remain");
  if (countsAfter.devices !== 0) problems.push("device rows remain");
  if (countsAfter.activityLogsWithoutOrganization !== 0) {
    problems.push("organization-less activity rows remain");
  }
  for (const [table, count] of Object.entries(countsAfter.orgScoped)) {
    if (count !== 0) problems.push(`${table} still holds ${count} QA-org row(s)`);
  }
  if (auditResidue !== 0) {
    problems.push(
      `${auditResidue} platform-level audit row(s) reference QA ids; ` +
        "documented exception requiring operator disposition, not deleted",
    );
  }

  console.log(
    JSON.stringify(
      { dryRun: false, completed, countsBefore, countsAfter, auditResidue, problems },
      null,
      2,
    ),
  );
  if (problems.length > 0) {
    fail(`cleanup incomplete: ${problems.join("; ")}`);
  }
  console.log("qa-cleanup: zero residue verified.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    fail(error instanceof Error ? error.message : String(error));
  });
}
