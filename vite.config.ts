import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import { apiContractPlugin } from "./scripts/api-contract.ts";

// Native Vite/TanStack Start configuration (no Lovable wrapper): the wrapper
// injected vite-tsconfig-paths (now built into Vite) and Nitro options that
// produced build warnings. Nitro auto-detects the deploy preset
// (NITRO_PRESET / Vercel / Netlify / Cloudflare) and defaults to
// cloudflare-module, matching the previous build output.
//
// The api-contract CLI (scripts/gen-api.ts) only loads route modules to read
// their declarations; it never serves or builds, so Nitro is skipped there —
// its fetchable dev environment otherwise tries to boot a worker entry the
// CLI does not need and logs a load error on every run.
const contractCli = Boolean(process.env["LOVABLE_API_CONTRACT_CLI"]);

export default defineConfig(({ command }) => {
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
