import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import { apiContractPlugin } from "./scripts/api-contract.ts";
import { assembleFonts } from "./scripts/assemble-fonts.mjs";

// Native Vite/TanStack Start configuration: tsconfig paths are built
// into Vite, and Nitro options are set explicitly here. Nitro
// auto-detects the deploy preset
// (NITRO_PRESET / Vercel / Netlify / Cloudflare) and defaults to
// cloudflare-module, matching the previous build output.
//
// The api-contract CLI (scripts/gen-api.ts) only loads route modules to read
// their declarations; it never serves or builds, so Nitro is skipped there —
// its fetchable dev environment otherwise tries to boot a worker entry the
// CLI does not need and logs a load error on every run.
const contractCli = Boolean(process.env["MADRASTI_API_CONTRACT_CLI"]);

// Assemble the self-hosted fonts (fonts-src/ text parts, fingerprinted,
// fail-closed) at config load, not only from package.json scripts.
// PR #128 shipped to Vercel with a build script that lacked the
// assemble-fonts step, so `bun run build` succeeded while every
// /fonts/*.woff2 404'd live; the package.json wiring stays, but any
// entry point that loads this config (vite build/dev/preview, whatever
// command or preset the host runs) now guarantees the generated
// public/fonts/ files exist before Vite copies publicDir or resolves
// the @font-face URLs in styles.css. The contract CLI only reads route
// declarations and must stay side-effect free, so it is exempt.
if (!contractCli) assembleFonts(fileURLToPath(new URL(".", import.meta.url)));

export default defineConfig(({ command, mode }) => {
  // Fail closed at build time (owner order 2026-12-28): a production
  // bundle must carry the expected Supabase project ref from the
  // deployment environment (VITE_EXPECTED_SUPABASE_PROJECT_REF, set
  // in Vercel / the build shell). Without it the runtime guard would
  // refuse every hosted URL, so shipping such a bundle is pointless;
  // failing the build surfaces the missing variable before deploy.
  // The value itself is never committed. The api-contract CLI only
  // reads route declarations and stays exempt, as with fonts above.
  if (command === "build" && mode === "production" && !contractCli) {
    const expectedRef = process.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"]?.trim();
    if (!expectedRef || !/^[a-z0-9]{20}$/.test(expectedRef.toLowerCase())) {
      throw new Error(
        "VITE_EXPECTED_SUPABASE_PROJECT_REF must be set in the build environment " +
          "(the expected Supabase project ref from your deployment environment; " +
          "never commit its value). Refusing to build a production bundle without it.",
      );
    }
  }
  const apiContract = apiContractPlugin();
  // The contract plugin's load hook only records module hashes for the dev
  // server's generator; in a production build it returns null for every one
  // of the ~2,500 modules while still costing a JS callback each (it showed
  // up at 11-15% in Rolldown's PLUGIN_TIMINGS). Strip it for builds; the
  // buildStart version gate stays, so no check is weakened.
  if (command === "build") delete apiContract.load;
  return {
    build: {
      rolldownOptions: {
        checks: {
          // Radix packages ship "use client" directives; this TanStack Start
          // app has no RSC client boundaries for them to mark, and Rolldown
          // dropped them silently before 1.5. Silence only that directive
          // warning so the build stays at zero warnings.
          moduleLevelDirective: false,
          // [PLUGIN_TIMINGS] is a performance measurement, not a code
          // warning: the named plugins are mandatory correctness gates
          // (TanStack import-protection/router compiler, Tailwind CSS) and
          // their share is a denominator effect of the fast native
          // pipeline (measured 34-77% for the same tree under varying
          // load; see docs/quality.md). The measurement therefore runs
          // only inside the check:build gate, which sets
          // MADRASTI_BUILD_TIMINGS=1 and classifies every named plugin
          // (failing on any non-allowlisted one). A plain build emits no
          // notice; the gate is not weakened, it is where the notice is
          // read.
          bundlerTimings: process.env["MADRASTI_BUILD_TIMINGS"] === "1",
        },
        output: {
          // Rolldown 1.5 merges the locale, Supabase and i18n common chunks
          // into the entry chunk (877 kB, over the 500 kB warning limit);
          // keep them as their own cacheable chunks as before the upgrade.
          codeSplitting: {
            groups: [
              { name: "locales", test: /src[\\/]locales[\\/]/ },
              { name: "supabase", test: /node_modules[\\/]@supabase[\\/]/ },
              { name: "i18n", test: /node_modules[\\/](i18next|react-i18next)[\\/]/ },
            ],
          },
        },
      },
    },
    resolve: {
      tsconfigPaths: true,
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    plugins: [
      tanstackStart({
        // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
        server: { entry: "server" },
      }),
      viteReact(),
      tailwindcss(),
      ...(contractCli
        ? []
        : [
            nitro({
              defaultPreset: "cloudflare-module",
              inlineDynamicImports: false,
            }),
            {
              // Nitro's cloudflare preset sets inlineDynamicImports on the nitro
              // environment while Rolldown codeSplitting is also configured, which
              // Rolldown ignores with a warning. Chunked output is equivalent for
              // the module worker, so drop the ignored option.
              name: "madrasti:nitro-output",
              configEnvironment(
                name: string,
                config: { build?: { rolldownOptions?: { output?: unknown } } },
              ) {
                if (name !== "nitro") return;
                const output = config.build?.rolldownOptions?.output;
                if (output && !Array.isArray(output))
                  delete (output as { inlineDynamicImports?: unknown }).inlineDynamicImports;
              },
            },
          ]),
      apiContract,
    ],
  };
});
