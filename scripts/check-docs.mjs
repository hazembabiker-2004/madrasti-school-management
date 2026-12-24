// Documentation gate: relative links resolve, the entry documents carry no
// Lovable workflow instructions (development is direct in this repository),
// and docs/quality.md documents every step of the `quality` script so the
// gate and its documentation cannot drift apart.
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

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Docs check passed: ${docs.length} documents, links resolve, quality gate documented.`);
