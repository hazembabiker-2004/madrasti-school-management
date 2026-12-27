// madrasti-api-contract: maintained in this repository; extend behavior in app code.
import { createFileRoute } from "@tanstack/react-router";

import { resolvePublicConfigFromEnv } from "@/lib/public-config";

/**
 * Runtime public Supabase config for the browser.
 *
 * When the hosting project carries only server-side environment names
 * (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY or the Vercel–Supabase
 * integration names), the Vite build cannot inline VITE_* values and
 * the client would dead-end on the config alert. This route serves the
 * same public values from the server environment at runtime.
 * resolvePublicConfigFromEnv runs the public-key and project guards,
 * so a secret/service-role key or a wrong-project URL is never served:
 * misconfiguration answers 503 with no values at all.
 */
export const Route = createFileRoute("/api/public/config")({
  server: {
    handlers: {
      GET: async () => {
        const config =
          typeof process === "undefined"
            ? null
            : resolvePublicConfigFromEnv(process.env, process.env["NODE_ENV"] === "production");
        if (!config) {
          return Response.json(
            { error: "config_unavailable" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
        return Response.json(config, {
          headers: { "Cache-Control": "no-store" },
        });
      },
    },
  },
});
