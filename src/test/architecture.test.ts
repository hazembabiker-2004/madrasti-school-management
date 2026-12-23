import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Guards for docs/clean-code-standard.md. These are ratchets: known debt is
// pinned exactly so it can only shrink, never grow silently.

const root = process.cwd();

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .map((name) => join(dir, name));
}

describe("architecture: source of truth", () => {
  it("supabase config points at the one live project ref", () => {
    expect(read("supabase/config.toml")).toContain('project_id = "lprrpexfdfpfegyqnjny"');
  });

  it("no service_role client or key exists in application code", () => {
    for (const file of sourceFiles("src")) {
      if (file === join("src", "test", "architecture.test.ts")) continue;
      const text = read(file);
      expect(text, file).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(text, file).not.toContain("supabaseAdmin");
    }
    expect(existsSync(join(root, "src/integrations/supabase/client.server.ts"))).toBe(false);
  });

  it("no Lovable code remains in application code", () => {
    for (const file of sourceFiles("src")) {
      if (file === join("src", "test", "architecture.test.ts")) continue;
      expect(read(file), file).not.toContain("@lovable.dev");
    }
    expect(existsSync(join(root, "src/integrations/lovable/index.ts"))).toBe(false);
    expect(existsSync(join(root, "src/lib/lovable-error-reporting.ts"))).toBe(false);
  });

  it("generated database types miss exactly the pinned phase07-11 tables", () => {
    const types = read("src/integrations/supabase/types.ts");
    const tablesSection = types.split("Tables: {")[1]?.split("Views:")[0] ?? "";
    const typed = new Set([...tablesSection.matchAll(/^ {6}([a-z_]+): \{/gm)].map((m) => m[1]));

    const migrated = new Set<string>();
    const sqlFiles = [
      "docs/sql/phase01_core.sql",
      ...readdirSync(join(root, "supabase/migrations"))
        .filter((name) => name.endsWith(".sql"))
        .map((name) => join("supabase/migrations", name)),
    ];
    for (const file of sqlFiles) {
      const sql = read(file).toLowerCase();
      for (const match of sql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_]+)/g)) {
        migrated.add(match[1]);
      }
    }

    const missing = [...migrated].filter((table) => !typed.has(table)).sort();
    // Ratchet: regenerating types from the fully applied schema must shrink
    // this list to []; adding a table without regenerating fails here.
    expect(missing).toEqual([
      "academic_terms",
      "academic_years",
      "attendance_corrections",
      "attendance_records",
      "attendance_sessions",
      "class_sections",
      "education_stages",
      "enrollments",
      "fee_items",
      "finance_corrections",
      "grade_assessments",
      "grade_corrections",
      "grade_levels",
      "grade_scores",
      "guardians",
      "invoice_installments",
      "invoice_lines",
      "payment_allocations",
      "staff_members",
      "student_discounts",
      "student_guardians",
      "student_invoices",
      "student_payments",
      "students",
      "subjects",
      "timetable_entries",
      "timetable_rooms",
    ]);
  });
});

describe("architecture: layer boundaries", () => {
  it("only the pinned auth routes touch the supabase client directly", () => {
    const allowed = new Set([
      join("src", "routes", "index.tsx"),
      join("src", "routes", "login.tsx"),
      join("src", "routes", "setup.tsx"),
    ]);
    for (const file of sourceFiles(join("src", "routes"))) {
      if (allowed.has(file)) continue;
      expect(read(file), file).not.toContain("integrations/supabase/client");
    }
    const allowedComponents = new Set([join("src", "components", "app", "RequireAuth.tsx")]);
    for (const file of sourceFiles(join("src", "components"))) {
      if (allowedComponents.has(file)) continue;
      expect(read(file), file).not.toContain("integrations/supabase/client");
    }
  });

  it("no explicit any outside generated files", () => {
    for (const file of sourceFiles("src")) {
      if (file.endsWith("routeTree.gen.ts")) continue;
      if (file === join("src", "test", "architecture.test.ts")) continue;
      expect(read(file), file).not.toMatch(/:\s*any\b|<any>|as any\b/);
    }
  });
});
