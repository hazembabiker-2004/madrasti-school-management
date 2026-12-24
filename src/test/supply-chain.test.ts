import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(join(root, path)).isDirectory() ? sourceFiles(path) : [path];
  });
}

describe("supply-chain and secrets invariants", () => {
  it("never tracks a real .env and ignores credential material", () => {
    expect(existsSync(join(root, ".env"))).toBe(false);
    const gitignore = read(".gitignore");
    for (const pattern of [".env*", "!.env.example", "*.pem", "*.key", "credentials.json"]) {
      expect(gitignore).toContain(pattern);
    }
    const expoGitignore = read("expo/.gitignore");
    for (const pattern of [".env", ".env.*", "!.env.example", "*.keystore", ".expo/"]) {
      expect(expoGitignore).toContain(pattern);
    }
  });

  it("points supabase/config.toml at the live project ref", () => {
    expect(read("supabase/config.toml")).toContain('project_id = "lprrpexfdfpfegyqnjny"');
  });

  it("has no service-role client and no code reading its key", () => {
    expect(existsSync(join(root, "src/integrations/supabase/client.server.ts"))).toBe(false);
    const offenders = sourceFiles("src")
      .filter((path) => /\.(ts|tsx)$/.test(path) && !path.includes("supply-chain.test"))
      .filter((path) => read(path).includes("SUPABASE_SERVICE_ROLE_KEY"));
    expect(offenders).toEqual([]);
    expect(read(".env.example")).toContain("FORBIDDEN");
  });

  it("pins CI template actions to SHAs with read-only permissions", () => {
    const ci = read("docs/github-actions-ci.yml");
    expect(ci).toContain("permissions:\n  contents: read");
    expect(ci).not.toContain("pull_request_target");
    const uses = [...ci.matchAll(/uses:\s*(\S+)/g)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) {
      expect(action).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+@[0-9a-f]{40}$/);
    }
    expect(ci).toContain("bun install --frozen-lockfile");
    expect(ci).toContain("persist-credentials: false");
  });

  it("keeps the release-age guard without bypasses and bounded ranges", () => {
    const bunfig = read("bunfig.toml");
    expect(bunfig).toContain("minimumReleaseAge = 86400");
    expect(bunfig).not.toMatch(/^minimumReleaseAgeExcludes\s*=/m);
    const pkg = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      overrides: Record<string, string>;
    };
    const ranges = [
      ...Object.values(pkg.dependencies),
      ...Object.values(pkg.devDependencies),
      ...Object.values(pkg.overrides),
    ];
    for (const range of ranges) {
      expect(range).not.toBe("0.x");
      expect(range).not.toMatch(/^>=[^<]+$/);
    }
    expect(pkg.dependencies).not.toHaveProperty("@hookform/resolvers");
    expect(pkg.dependencies).not.toHaveProperty("date-fns");
  });
});
