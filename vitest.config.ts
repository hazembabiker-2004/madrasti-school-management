import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // Standard coverage path: `vitest run --coverage`. It needs the
    // @vitest/coverage-v8 devDependency, which is not installed yet; until
    // the FE team adds it, `bun run test:coverage` measures coverage
    // offline via Node's V8 coverage (src/test/wave2/coverage-report.mjs).
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "html"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/test/**",
        "src/routeTree.gen.ts",
        "src/integrations/supabase/types.ts",
        "src/**/*.d.ts",
      ],
    },
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
});
