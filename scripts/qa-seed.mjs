// Local validator for the QA seed contract (g28-01/g28-06): the seed
// manifest that must exist before any live QA data is created, so the
// nine-role / 14-identity run is countable up front and removable
// afterwards by scripts/qa-cleanup.mjs. Design, the execution order at
// Admin time, and the acceptance matrix live in docs/qa-seed.md.
//
// This script is deliberately offline: no network, no environment
// credentials, no secrets. It only reads one JSON file and refuses any
// deviation from the contract, so a malformed or drifting seed plan is
// caught before a single live row exists.
//
// Usage:
//   node scripts/qa-seed.mjs --manifest qa-seed.json [--phase plan|recorded]
//       plan (default): ids are the QA300-PLACEHOLDER-* dummies from
//       scripts/qa-seed.template.json; validate before creating data.
//       recorded: ids are the real uuids captured at creation time;
//       validate before QA starts and again before cleanup. The same
//       recorded file is the qa-cleanup.mjs manifest (its
//       organizations/authUsers subset is exactly what cleanup reads).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const SEED_SCHEMA = "qa300-seed/v1";

// The nine roles resolved from the migrations (g28-01): eight seeded
// per organization by create_organization plus the platform role.
export const ORG_ROLES = [
  "owner",
  "admin",
  "academic_admin",
  "branch_manager",
  "accountant",
  "registrar",
  "teacher",
  "viewer",
];
export const PLATFORM_ROLE = "platform_super_admin";

// Plan limits from the subscription_plans seed (phase01_core):
// starter 1 branch / 10 users / 300 students cannot hold this seed
// (2 branches per organization), growth 5/50/2000 fits, enterprise is
// unbounded (null). The validator checks the numbers, so a plan that
// cannot hold the seed is refused even if its name looks plausible.
export const PLAN_LIMITS = {
  starter: { maxBranches: 1, maxUsers: 10, maxStudents: 300 },
  growth: { maxBranches: 5, maxUsers: 50, maxStudents: 2000 },
  enterprise: { maxBranches: null, maxUsers: null, maxStudents: null },
};

// Exact per-organization seed counts (g28-06). Any drift is a
// different seed than the one the acceptance matrix was written for.
export const SEED_COUNTS = {
  branches: 2,
  classrooms: 3,
  students: 30,
  studentsPerBranch: 15,
  staff: 5,
  attendanceSheets: 1,
  invoices: 10,
  notifications: 1,
  timetableWeeks: 1,
  logoObjects: 1,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DUMMY_UUID_RE = /^0{8}-0{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-0{11}[0-9a-f]$/;
const SECRET_KEY_RE = /password|secret|token|service_?role|api_?key|credential/i;
const SECRET_VALUE_RE = /sb_secret_[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{20,}/;

const EXPECTED_ORGS = [
  {
    key: "QA300-ORG-A",
    slug: "qa300-org-a",
    dataMarker: "QA300-A",
    branchKeys: ["QA300-BRANCH-A1", "QA300-BRANCH-A2"],
  },
  {
    key: "QA300-ORG-B",
    slug: "qa300-org-b",
    dataMarker: "QA300-B",
    branchKeys: ["QA300-BRANCH-B1", "QA300-BRANCH-B2"],
  },
];

// The 12 QA Auth accounts. The platform Admin is a real account and is
// never recorded here (no email, no id); the anonymous identity has no
// account. 12 QA accounts + Admin + anonymous = 14 identities.
const EXPECTED_AUTH_USERS = new Map([
  ["QA300-USER-OWNER-A", "qa300-owner-a@example.invalid"],
  ["QA300-USER-ADMIN-A", "qa300-admin-a@example.invalid"],
  ["QA300-USER-ACADEMIC-ADMIN-A", "qa300-academic-admin-a@example.invalid"],
  ["QA300-USER-BRANCH-MANAGER-A", "qa300-branch-manager-a@example.invalid"],
  ["QA300-USER-ACCOUNTANT-A", "qa300-accountant-a@example.invalid"],
  ["QA300-USER-REGISTRAR-A", "qa300-registrar-a@example.invalid"],
  ["QA300-USER-TEACHER-A", "qa300-teacher-a@example.invalid"],
  ["QA300-USER-VIEWER-A", "qa300-viewer-a@example.invalid"],
  ["QA300-USER-OWNER-B", "qa300-owner-b@example.invalid"],
  ["QA300-USER-BRANCH-MANAGER-B", "qa300-branch-manager-b@example.invalid"],
  ["QA300-USER-VIEWER-B", "qa300-viewer-b@example.invalid"],
  ["QA300-USER-NO-ROLE", "qa300-no-role@example.invalid"],
]);

// The exact 14 identities: platform Admin, all eight roles in org A,
// owner/branch_manager/viewer in org B, one account with no role, and
// no session. Branch scope pins branch_manager to A1/B1 and teacher
// to A2 so branch isolation has a same-organization counterparty.
const EXPECTED_IDENTITIES = [
  ["QA300-IDENTITY-PLATFORM-ADMIN", "platform_admin", PLATFORM_ROLE, null, null, "platform", null],
  [
    "QA300-IDENTITY-OWNER-A",
    "org_role",
    "owner",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-OWNER-A",
  ],
  [
    "QA300-IDENTITY-ADMIN-A",
    "org_role",
    "admin",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-ADMIN-A",
  ],
  [
    "QA300-IDENTITY-ACADEMIC-ADMIN-A",
    "org_role",
    "academic_admin",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-ACADEMIC-ADMIN-A",
  ],
  [
    "QA300-IDENTITY-BRANCH-MANAGER-A",
    "org_role",
    "branch_manager",
    "QA300-ORG-A",
    "QA300-BRANCH-A1",
    "branch",
    "QA300-USER-BRANCH-MANAGER-A",
  ],
  [
    "QA300-IDENTITY-ACCOUNTANT-A",
    "org_role",
    "accountant",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-ACCOUNTANT-A",
  ],
  [
    "QA300-IDENTITY-REGISTRAR-A",
    "org_role",
    "registrar",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-REGISTRAR-A",
  ],
  [
    "QA300-IDENTITY-TEACHER-A",
    "org_role",
    "teacher",
    "QA300-ORG-A",
    "QA300-BRANCH-A2",
    "branch",
    "QA300-USER-TEACHER-A",
  ],
  [
    "QA300-IDENTITY-VIEWER-A",
    "org_role",
    "viewer",
    "QA300-ORG-A",
    null,
    "organization",
    "QA300-USER-VIEWER-A",
  ],
  [
    "QA300-IDENTITY-OWNER-B",
    "org_role",
    "owner",
    "QA300-ORG-B",
    null,
    "organization",
    "QA300-USER-OWNER-B",
  ],
  [
    "QA300-IDENTITY-BRANCH-MANAGER-B",
    "org_role",
    "branch_manager",
    "QA300-ORG-B",
    "QA300-BRANCH-B1",
    "branch",
    "QA300-USER-BRANCH-MANAGER-B",
  ],
  [
    "QA300-IDENTITY-VIEWER-B",
    "org_role",
    "viewer",
    "QA300-ORG-B",
    null,
    "organization",
    "QA300-USER-VIEWER-B",
  ],
  ["QA300-IDENTITY-NO-ROLE", "no_role", null, null, null, "none", "QA300-USER-NO-ROLE"],
  ["QA300-IDENTITY-ANONYMOUS", "anonymous", null, null, null, "none", null],
];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkKeys(errors, label, record, allowed) {
  for (const key of Object.keys(record)) {
    if (SECRET_KEY_RE.test(key)) {
      errors.push(`${label}.${key}: secret-bearing fields are forbidden in the seed manifest`);
    } else if (!allowed.includes(key)) {
      errors.push(`${label}.${key}: unknown field (contract deviation)`);
    }
  }
  for (const key of allowed) {
    if (!(key in record)) errors.push(`${label}.${key}: missing required field`);
  }
}

function scanSecrets(errors, label, value) {
  if (typeof value === "string" && SECRET_VALUE_RE.test(value)) {
    errors.push(`${label}: value looks like a secret; secrets never enter the seed manifest`);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => scanSecrets(errors, `${label}[${i}]`, item));
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) scanSecrets(errors, `${label}.${key}`, item);
  }
}

function checkId(errors, label, key, id, phase, seenIds) {
  if (phase === "plan") {
    const placeholder = `QA300-PLACEHOLDER-${String(key).replace(/^QA300-/, "")}`;
    if (id !== placeholder) {
      errors.push(
        `${label}.id must be the dummy ${placeholder} in plan phase (got ${String(id)}); ` +
          "real ids belong only in the recorded manifest",
      );
    }
    return;
  }
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    errors.push(`${label}.id must be the recorded lowercase uuid in recorded phase: ${String(id)}`);
  } else if (DUMMY_UUID_RE.test(id)) {
    errors.push(`${label}.id is a dummy uuid; recorded phase needs the id captured at creation`);
  } else if (seenIds.has(id)) {
    errors.push(`${label}.id duplicates another recorded id: ${id}`);
  } else {
    seenIds.add(id);
  }
}

function validateOrganizations(errors, organizations, identities, phase, seenIds) {
  if (!Array.isArray(organizations) || organizations.length !== EXPECTED_ORGS.length) {
    errors.push(
      `organizations must contain exactly ${EXPECTED_ORGS.length} entries (QA300-ORG-A/B)`,
    );
    return;
  }
  organizations.forEach((org, i) => {
    const expected = EXPECTED_ORGS[i];
    const label = `organizations[${i}]`;
    if (!isRecord(org)) {
      errors.push(`${label} must be an object`);
      return;
    }
    checkKeys(errors, label, org, [
      "key",
      "id",
      "name",
      "slug",
      "plan",
      "dataMarker",
      "branches",
      "counts",
    ]);
    if (org.key !== expected.key) errors.push(`${label}.key must be ${expected.key}`);
    checkId(errors, label, org.key, org.id, phase, seenIds);
    if (typeof org.name !== "string" || !org.name.startsWith("QA300-")) {
      errors.push(`${label}.name must start with QA300- (refusing non-QA organization)`);
    }
    if (org.slug !== expected.slug) errors.push(`${label}.slug must be ${expected.slug}`);
    if (org.dataMarker !== expected.dataMarker) {
      errors.push(`${label}.dataMarker must be ${expected.dataMarker}`);
    }
    if (!Array.isArray(org.branches) || org.branches.length !== expected.branchKeys.length) {
      errors.push(`${label}.branches must contain exactly ${expected.branchKeys.length} branches`);
    } else {
      org.branches.forEach((branch, j) => {
        const branchLabel = `${label}.branches[${j}]`;
        if (!isRecord(branch)) {
          errors.push(`${branchLabel} must be an object`);
          return;
        }
        checkKeys(errors, branchLabel, branch, ["key", "name"]);
        if (branch.key !== expected.branchKeys[j]) {
          errors.push(`${branchLabel}.key must be ${expected.branchKeys[j]}`);
        }
        if (typeof branch.name !== "string" || !branch.name.startsWith("QA300-")) {
          errors.push(`${branchLabel}.name must start with QA300-`);
        }
      });
    }
    if (!isRecord(org.counts)) {
      errors.push(`${label}.counts must be an object with the exact seed counts`);
    } else {
      checkKeys(errors, `${label}.counts`, org.counts, Object.keys(SEED_COUNTS));
      for (const [countKey, expectedCount] of Object.entries(SEED_COUNTS)) {
        if (org.counts[countKey] !== expectedCount) {
          errors.push(
            `${label}.counts.${countKey} must be exactly ${expectedCount} (got ${String(org.counts[countKey])})`,
          );
        }
      }
    }
    const limits = PLAN_LIMITS[org.plan];
    if (!limits) {
      errors.push(`${label}.plan must be one of ${Object.keys(PLAN_LIMITS).join("/")}`);
      return;
    }
    const members = Array.isArray(identities)
      ? identities.filter((identity) => isRecord(identity) && identity.organizationKey === org.key)
          .length
      : 0;
    const usage = [
      ["branches", SEED_COUNTS.branches, limits.maxBranches, "LIMIT_BRANCHES_REACHED"],
      ["users", members, limits.maxUsers, "LIMIT_USERS_REACHED"],
      ["students", SEED_COUNTS.students, limits.maxStudents, "LIMIT_STUDENTS_REACHED"],
    ];
    for (const [what, used, max, limitError] of usage) {
      if (max !== null && used > max) {
        errors.push(
          `${label} plan ${org.plan} allows ${max} ${what} but the seed needs ${used} (${limitError}); ` +
            "choose growth or enterprise",
        );
      }
    }
  });
}

function validateAuthUsers(errors, authUsers, phase, seenIds) {
  if (!Array.isArray(authUsers) || authUsers.length !== EXPECTED_AUTH_USERS.size) {
    errors.push(`authUsers must contain exactly ${EXPECTED_AUTH_USERS.size} QA accounts`);
    return;
  }
  authUsers.forEach((user, i) => {
    const label = `authUsers[${i}]`;
    if (!isRecord(user)) {
      errors.push(`${label} must be an object`);
      return;
    }
    checkKeys(errors, label, user, ["key", "id", "email"]);
    const expectedEmail = EXPECTED_AUTH_USERS.get(user.key);
    if (!expectedEmail) {
      errors.push(`${label}.key is not a contract QA account: ${String(user.key)}`);
    } else if (user.email !== expectedEmail) {
      errors.push(
        `${label}.email must be ${expectedEmail} (qa300- local part, example.invalid domain only)`,
      );
    }
    checkId(errors, label, user.key, user.id, phase, seenIds);
  });
  const keys = authUsers.filter(isRecord).map((user) => user.key);
  if (new Set(keys).size !== keys.length) errors.push("authUsers keys must be unique");
}

function validateIdentities(errors, identities) {
  if (!Array.isArray(identities) || identities.length !== EXPECTED_IDENTITIES.length) {
    errors.push(`identities must contain exactly ${EXPECTED_IDENTITIES.length} entries`);
    return;
  }
  const fields = ["key", "kind", "role", "organizationKey", "branchKey", "scope", "authUserKey"];
  identities.forEach((identity, i) => {
    const label = `identities[${i}]`;
    if (!isRecord(identity)) {
      errors.push(`${label} must be an object`);
      return;
    }
    checkKeys(errors, label, identity, fields);
    const expected = EXPECTED_IDENTITIES[i];
    fields.forEach((field, j) => {
      if (identity[field] !== expected[j]) {
        errors.push(
          `${label}.${field} must be ${JSON.stringify(expected[j])} (got ${JSON.stringify(identity[field])})`,
        );
      }
    });
  });
  const roles = new Set(identities.filter(isRecord).map((identity) => identity.role));
  for (const role of [...ORG_ROLES, PLATFORM_ROLE]) {
    if (!roles.has(role)) errors.push(`identities do not cover role ${role} (nine roles required)`);
  }
}

/**
 * Validate a seed manifest against the full contract. `phase` is
 * "plan" (template dummies, before creation) or "recorded" (real
 * uuids captured at creation). Returns error strings; empty is valid.
 * Pure: no I/O, so gates.test.mjs can prove every refusal.
 */
export function validateSeedManifest(manifest, phase = "plan") {
  if (phase !== "plan" && phase !== "recorded") {
    return [`phase must be plan or recorded (got ${String(phase)})`];
  }
  if (!isRecord(manifest)) return ["manifest must be a JSON object (see docs/qa-seed.md)"];
  const errors = [];
  scanSecrets(errors, "manifest", manifest);
  checkKeys(errors, "manifest", manifest, [
    "schema",
    "seedKey",
    "organizations",
    "authUsers",
    "identities",
  ]);
  if (manifest.schema !== SEED_SCHEMA) errors.push(`manifest.schema must be ${SEED_SCHEMA}`);
  if (typeof manifest.seedKey !== "string" || !/^QA300-SEED-\d{3}$/.test(manifest.seedKey)) {
    errors.push("manifest.seedKey must look like QA300-SEED-001");
  }
  const seenIds = new Set();
  validateOrganizations(errors, manifest.organizations, manifest.identities, phase, seenIds);
  validateAuthUsers(errors, manifest.authUsers, phase, seenIds);
  validateIdentities(errors, manifest.identities);
  return errors;
}

/** Countable summary printed by the CLI and copied into the QA report. */
export function seedSummary(manifest) {
  const organizations = Array.isArray(manifest?.organizations) ? manifest.organizations : [];
  return {
    schema: manifest?.schema,
    seedKey: manifest?.seedKey,
    organizations: organizations.length,
    branches: organizations.reduce(
      (sum, org) => sum + (Array.isArray(org?.branches) ? org.branches.length : 0),
      0,
    ),
    identities: Array.isArray(manifest?.identities) ? manifest.identities.length : 0,
    authUsers: Array.isArray(manifest?.authUsers) ? manifest.authUsers.length : 0,
    roles: [...ORG_ROLES, PLATFORM_ROLE].length,
    students: organizations.length * SEED_COUNTS.students,
    invoices: organizations.length * SEED_COUNTS.invoices,
    logoObjects: organizations.length * SEED_COUNTS.logoObjects,
  };
}

/** Parse CLI arguments. Returns { args, errors }. Pure. */
export function parseSeedArgs(argv) {
  const args = { manifest: undefined, phase: "plan", help: false };
  const errors = [];
  const seenFlags = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--manifest" || arg === "--phase") {
      if (seenFlags.has(arg)) errors.push(`duplicate argument: ${arg}`);
      seenFlags.add(arg);
    }
    if (arg === "--manifest" || arg === "--phase") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        errors.push(`${arg} needs a value`);
      } else {
        i += 1;
        if (arg === "--manifest") args.manifest = value;
        if (arg === "--phase") args.phase = value;
      }
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else {
      errors.push(`unknown argument: ${arg}`);
    }
  }
  if (!args.help && !args.manifest) errors.push("--manifest <qa-seed.json> is required");
  if (args.phase !== "plan" && args.phase !== "recorded") {
    errors.push(`--phase must be plan or recorded (got ${args.phase})`);
  }
  return { args, errors };
}

function main(argv) {
  const { args, errors } = parseSeedArgs(argv);
  if (errors.length > 0) {
    for (const error of errors) console.error(`qa-seed: ${error}`);
    return 2;
  }
  if (args.help) {
    console.log(
      "Usage: node scripts/qa-seed.mjs --manifest <qa-seed.json> [--phase plan|recorded]\n" +
        "Offline contract check only: no network, no credentials, no writes.",
    );
    return 0;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(args.manifest, "utf8"));
  } catch (error) {
    // No parser message: JSON.parse errors quote a snippet of the
    // input, which must not reach logs if the path is wrong.
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    console.error(
      `qa-seed: cannot read manifest: ${code ? `unreadable file (${code})` : "invalid JSON"}`,
    );
    return 2;
  }
  const problems = validateSeedManifest(manifest, args.phase);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`qa-seed: ${problem}`);
    return 2;
  }
  console.log(JSON.stringify({ ok: true, phase: args.phase, ...seedSummary(manifest) }, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
