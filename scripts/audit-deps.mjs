// Dependency vulnerability audit against OSV (api.osv.dev).
//
// `bun audit` posts to npm's bulk-advisories endpoint, which returns 403 in
// this environment, so it proves nothing either way. This checker instead
// queries OSV for every exact name@version locked in bun.lock (web) and
// expo/bun.lock — no sampling, no range guessing. Exit 1 when any locked
// package has a known vulnerability, 2 when OSV cannot be reached (unknown
// is reported as unknown, never as clean).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function lockedPackages(lockText) {
  const start = lockText.indexOf('"packages": {');
  if (start < 0) throw new Error("no packages section in lockfile");
  const found = new Map();
  const re = /"[^"]+": \[\s*"((?:@[^"/]+\/)?[^"@]+)@([^"]+)"/g;
  let match;
  while ((match = re.exec(lockText.slice(start))) !== null) {
    const [, name, version] = match;
    if (version.includes("workspace:") || version.includes("file:")) continue;
    found.set(`${name}@${version}`, { name, version });
  }
  const packages = [...found.values()].sort((a, b) =>
    `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`),
  );
  // Count confirmation (wave333 supply-8): every package entry key in
  // the packages section must have produced exactly one regex match
  // (duplicates included; uniqueness is applied only above). If a
  // lockfile format change makes the entry regex silently skip
  // entries, the counts diverge and the audit fails closed instead of
  // querying a subset and reporting clean.
  const section = lockText.slice(start);
  const entryKeys = section.match(/^\s+"[^"]+": \[/gm)?.length ?? 0;
  const entryMatches = section.match(/"[^"]+": \[\s*"(?:@[^"/]+\/)?[^"@]+@[^"]+"/g)?.length ?? 0;
  if (entryKeys === 0 || entryKeys !== entryMatches)
    throw new Error(
      `lockfile parse count mismatch: ${entryMatches} entries parsed vs ${entryKeys} package keys`,
    );
  if (packages.length === 0) throw new Error("lockfile parsed to zero packages");
  return packages;
}

async function queryBatch(packages) {
  const hits = [];
  for (let i = 0; i < packages.length; i += 100) {
    const chunk = packages.slice(i, i + 100);
    const res = await fetch("https://api.osv.dev/v1/querybatch", {
      method: "POST",
      signal: AbortSignal.timeout(90_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        queries: chunk.map((p) => ({
          package: { ecosystem: "npm", name: p.name },
          version: p.version,
        })),
      }),
    });
    if (!res.ok) throw new Error(`OSV querybatch HTTP ${res.status}`);
    const data = /** @type {{ results?: { vulns?: { id: string }[] }[] }} */ (await res.json());
    if (!Array.isArray(data.results) || data.results.length !== chunk.length)
      throw new Error("OSV querybatch result count mismatch");
    chunk.forEach((p, j) => {
      const vulns = data.results[j].vulns ?? [];
      if (vulns.length) hits.push({ ...p, vulns: vulns.map((v) => v.id) });
    });
  }
  return hits;
}

async function vulnDetail(id) {
  const res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OSV vuln ${id} HTTP ${res.status}`);
  const vuln =
    /** @type {{ id: string, summary?: string, database_specific?: { severity?: string }, affected?: { ranges?: { events?: { fixed?: string }[] }[] }[] }} */ (
      await res.json()
    );
  const fixed = new Set();
  for (const affected of vuln.affected ?? [])
    for (const range of affected.ranges ?? [])
      for (const event of range.events ?? []) if (event.fixed) fixed.add(event.fixed);
  return {
    id: vuln.id,
    severity: vuln.database_specific?.severity ?? "UNKNOWN",
    fixed: [...fixed],
    summary: vuln.summary ?? "",
  };
}

async function main() {
  let vulnerable = 0;
  for (const [label, lock] of [
    ["web", "bun.lock"],
    ["expo", "expo/bun.lock"],
  ]) {
    const packages = lockedPackages(readFileSync(join(root, lock), "utf8"));
    const hits = await queryBatch(packages);
    console.log(
      `${label}: ${packages.length} locked packages queried against OSV, ${hits.length} vulnerable`,
    );
    for (const hit of hits) {
      vulnerable += 1;
      for (const id of hit.vulns) {
        const detail = await vulnDetail(id);
        console.log(
          `  ${hit.name}@${hit.version} ${detail.id} severity=${detail.severity} ` +
            `fixed=${detail.fixed.join(",") || "none"} :: ${detail.summary}`,
        );
      }
    }
  }
  if (vulnerable > 0) {
    console.error(`Dependency audit failed: ${vulnerable} vulnerable locked package(s).`);
    process.exit(1);
  }
  console.log("Dependency audit passed: 0 known vulnerabilities in locked packages (OSV).");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Dependency audit unknown: ${error.message}`);
    process.exit(2);
  });
}
