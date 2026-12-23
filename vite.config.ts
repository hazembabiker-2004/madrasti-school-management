import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import { apiContractPlugin } from "./scripts/api-contract";

// Native Vite/TanStack Start configuration (no Lovable wrapper): the wrapper
// injected vite-tsconfig-paths (now built into Vite) and Nitro options that
// produced build warnings. Nitro auto-detects the deploy preset
// (NITRO_PRESET / Vercel / Netlify / Cloudflare) and defaults to
// cloudflare-module, matching the previous build output.
export default defineConfig({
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
    nitro({
      defaultPreset: "cloudflare-module",
      inlineDynamicImports: false,
    }),
    apiContractPlugin(),
    {
      // Nitro's cloudflare preset sets inlineDynamicImports on the nitro
      // environment while Rolldown codeSplitting is also configured, which
      // Rolldown ignores with a warning. Chunked output is equivalent for
      // the module worker, so drop the ignored option.
      name: "madrasti:nitro-output",
      configEnvironment(name, config) {
        if (name !== "nitro") return;
        const output = config.build?.rolldownOptions?.output;
        if (output && !Array.isArray(output)) delete output.inlineDynamicImports;
      },
    },
  ],
});
