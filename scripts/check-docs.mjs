// Documentation gate: relative links resolve, the entry documents carry no
// Lovable workflow instructions (development is direct in this repository),
// docs/quality.md documents every step of the `quality` script, and every
// SQL suite count, assertion total and unique-label count mentioned in the
// documents matches supabase/tests/expected-counts.txt (the single source
// of truth) and the suite sources, so pinned numbers cannot go stale in
// prose while the SQL gate stays green.
//
// Usage: node scripts/check-docs.mjs [repo-root]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = process.argv[2] ?? ".";
const at = (path) => join(root, path);
const problems = [];

function markdownFiles(dir) {
  if (!existsSync(at(dir))) return [];
  return readdirSync(at(dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith(".md") ? [path] : [];
  });
}

const docs = ["README.md", "AGENTS.md", ...markdownFiles("docs")];
for (const doc of docs) {
  if (!existsSync(at(doc))) {
    problems.push(`missing document: ${doc}`);
    continue;
  }
  const body = readFileSync(at(doc), "utf8");
  for (const link of body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = link[1].trim().split(/\s+/)[0];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = target.split("#")[0];
    if (path && !existsSync(resolve(dirname(at(doc)), decodeURIComponent(path)))) {
      problems.push(`${doc}: broken relative link ${target}`);
    }
  }
}

for (const doc of ["README.md", "AGENTS.md"]) {
  if (!existsSync(at(doc))) continue;
  const body = readFileSync(at(doc), "utf8");
  if (/lovable\.dev|LOVABLE:BEGIN|ask lovable/i.test(body)) {
    problems.push(
      `${doc}: Lovable workflow instructions must not return; development is direct (see AGENTS.md)`,
    );
  }
}

const pkg = JSON.parse(readFileSync(at("package.json"), "utf8"));
const quality = pkg.scripts?.quality ?? "";
const qualityDoc = existsSync(at("docs/quality.md"))
  ? readFileSync(at("docs/quality.md"), "utf8")
  : "";
for (const step of quality.matchAll(/bun run ([\w:-]+)/g)) {
  // Whole-token match: documenting `test:scripts` must not count as
  // documenting `test`, nor `lint:expo` as `lint`.
  const documented = new RegExp(
    `(?<![\\w:-])${step[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w:-])`,
  );
  if (!documented.test(qualityDoc)) {
    problems.push(`docs/quality.md does not document quality step: ${step[1]}`);
  }
}

// Pinned SQL numbers in prose. A mention is one of the forms the documents
// actually use: a suite name (or its Arabic alias) followed by its count, a
// slash list of the suite counts in expected-counts order next to wording
// about the pinned suites, "المجموع <n>" / "<n> تأكيدات" for the total, and
// "<n> تسمية" for the unique assertion labels. Anything mentioned must
// equal the pin; unmentioned numbers are not required, but a mention with
// no pin file to check against fails closed (check:sql owns the pin file's
// existence for the suites themselves).
const pinsPath = "supabase/tests/expected-counts.txt";
/** @type {[string, number][]} */
const pins = [];
if (existsSync(at(pinsPath))) {
  for (const line of readFileSync(at(pinsPath), "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [name, count] = trimmed.split(/\s+/);
    if (name && /^[1-9]\d*$/.test(count ?? "")) pins.push([name, Number(count)]);
  }
}
const pinnedTotal = pins.reduce((sum, [, count]) => sum + count, 0);

// Unique assertion labels, counted exactly as check-sql-source.mjs counts
// them, from the suite sources (ci_bootstrap is not a suite).
let labelCount = null;
if (existsSync(at("supabase/tests"))) {
  const labels = new Set();
  for (const entry of readdirSync(at("supabase/tests"))) {
    if (!entry.endsWith(".sql") || entry === "ci_bootstrap.sql") continue;
    const body = readFileSync(at(`supabase/tests/${entry}`), "utf8");
    for (const label of body.matchAll(/raise exception '([TH]\d+[a-z0-9]*)\b/g)) {
      labels.add(label[1]);
    }
  }
  labelCount = labels.size;
}

const SUITE_ALIASES = {
  tenant_isolation: ["عزل المستأجرين"],
  rls_p0: ["RLS P0"],
  pre_live_hardening: ["تقوية ما قبل الإطلاق"],
  team150_sql_a: ["team150 SQL A"],
};
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Strip bidi marks, fold Arabic-Indic digits, and collapse line wraps so a
// count split across lines still reads as one mention.
const normalize = (body) =>
  body
    .replace(/[\u200e\u200f]/g, "")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/\s+/g, " ");

for (const doc of docs) {
  if (!existsSync(at(doc))) continue;
  const body = normalize(readFileSync(at(doc), "utf8"));
  let mentions = 0;
  const drift = (what, found, expected, source) => {
    mentions += 1;
    if (found !== expected) {
      problems.push(`${doc}: ${what} ${found} drifts from ${source} (${expected})`);
    }
  };

  for (const [name, count] of pins) {
    const aliases = [name, name.replaceAll("_", " "), ...(SUITE_ALIASES[name] ?? [])];
    for (const alias of new Set(aliases)) {
      const mention = new RegExp(`${escapeRegExp(alias)}\`?\\s+(\\d+)(?![\\d/])`, "g");
      for (const match of body.matchAll(mention)) {
        drift(`SQL suite ${name} count`, Number(match[1]), count, pinsPath);
      }
    }
  }

  // Slash lists are only suite counts when the wording right before them
  // says so; a schema fingerprint like 60/183/99/128 is not a suite list.
  for (const match of body.matchAll(/\d+(?:\/\d+)+/g)) {
    const before = body.slice(Math.max(0, match.index - 40), match.index);
    if (!/(حزم|مثبتة)/.test(before)) continue;
    const listed = match[0].split("/").map(Number);
    if (listed.length < 3 && listed.length !== pins.length) continue;
    mentions += 1;
    if (listed.length !== pins.length) {
      problems.push(
        `${doc}: pinned suite list ${match[0]} has ${listed.length} counts ` +
          `but ${pinsPath} pins ${pins.length} suites`,
      );
      continue;
    }
    listed.forEach((found, index) => {
      const [name, count] = pins[index];
      if (found !== count) {
        problems.push(
          `${doc}: SQL suite ${name} count ${found} in list ${match[0]} ` +
            `drifts from ${pinsPath} (${count})`,
        );
      }
    });
  }

  for (const match of body.matchAll(/المجموع\s+(\d+)/g)) {
    drift("SQL assertion total", Number(match[1]), pinnedTotal, `${pinsPath} sum`);
  }
  for (const match of body.matchAll(/(?<!المجموع )(?<!\d)(\d+)\s+تأكيدات(?![\p{L}])/gu)) {
    drift("SQL assertion total", Number(match[1]), pinnedTotal, `${pinsPath} sum`);
  }
  for (const match of body.matchAll(/(?<!\d)(\d+)\s+تسمية(?![\p{L}])/gu)) {
    mentions += 1;
    if (labelCount === null) {
      problems.push(
        `${doc}: unique assertion label count ${match[1]} cannot be verified: ` +
          "supabase/tests/ is missing",
      );
    } else if (Number(match[1]) !== labelCount) {
      problems.push(
        `${doc}: unique assertion label count ${match[1]} drifts from ` +
          `supabase/tests suites (${labelCount})`,
      );
    }
  }

  if (mentions > 0 && pins.length === 0) {
    problems.push(`${doc}: mentions pinned SQL counts but ${pinsPath} is missing or empty`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `Docs check passed: ${docs.length} documents, links resolve, quality gate documented` +
    (pins.length > 0
      ? `, pinned SQL counts match ${pinsPath} (${pins.map(([, count]) => count).join("/")}` +
        ` = ${pinnedTotal}, ${labelCount} unique labels).`
      : "."),
);
