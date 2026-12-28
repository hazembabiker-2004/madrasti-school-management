import { createClient } from "@supabase/supabase-js";

import { createAuthStorage } from "@/lib/device-security";
import { assertPublicSupabaseKey } from "./key-guard";
import { assertSupabaseProject, resolveServerSupabaseUrl } from "./project-guard";
import { resolveSupabaseConfig } from "./runtime-config";
import type { Database } from "./types";

export { assertPublicSupabaseKey };

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

// The public URL can be reachable only from the browser, so server requests go to the runtime URL of the same backend.
// The override is project-guarded (resolveServerSupabaseUrl): a wrong-project
// SUPABASE_URL on the server fails fast instead of receiving rewritten fetches.
function serverSupabaseUrl(publicUrl: string, supabaseKey: string): string | undefined {
  if (typeof process === "undefined") return undefined;
  return resolveServerSupabaseUrl(
    publicUrl,
    supabaseKey,
    {
      SUPABASE_URL: process.env["SUPABASE_URL"],
      SUPABASE_PUBLISHABLE_KEY: process.env["SUPABASE_PUBLISHABLE_KEY"],
      SUPABASE_PROJECT_REF: process.env["SUPABASE_PROJECT_REF"],
    },
    typeof window === "undefined",
  );
}

function createSupabaseFetch(supabaseUrl: string, supabaseKey: string): typeof fetch {
  const publicUrl = supabaseUrl.replace(/\/+$/, "");
  const serverUrl = serverSupabaseUrl(publicUrl, supabaseKey);
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);
    if (serverUrl) {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(`${publicUrl}/`)) {
        const target = serverUrl + url.slice(publicUrl.length);
        const request =
          typeof input === "string" || input instanceof URL ? target : new Request(target, input);
        return fetch(request, { ...init, headers });
      }
    }
    return fetch(input, { ...init, headers });
  };
}

function createSupabaseClient() {
  // Build-time VITE_* values first; when the hosting project only
  // carries server-side names, the runtime config fetched from
  // /api/public/config (cached locally) or, on the server, the process
  // environment supplies the same public values. See runtime-config.ts.
  const config = resolveSupabaseConfig();
  const SUPABASE_URL = config?.url;
  const SUPABASE_PUBLISHABLE_KEY = config?.key;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const message =
      "Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY. " +
      "Set them in the environment configuration.";
    console.error(`[Supabase] ${message}`);
    throw new Error(message);
  }

  assertPublicSupabaseKey(SUPABASE_PUBLISHABLE_KEY);
  assertSupabaseProject({
    url: SUPABASE_URL,
    key: SUPABASE_PUBLISHABLE_KEY,
    expectedProjectRef: config?.expectedProjectRef,
    production: import.meta.env.PROD,
  });

  const client = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      fetch: createSupabaseFetch(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY),
    },
    auth: {
      // localStorage normally; sessionStorage while shared-device mode
      // is on, so the session dies with the tab (device-security.ts).
      storage: typeof window === "undefined" ? undefined : createAuthStorage(),
      persistSession: true,
      autoRefreshToken: true,
      // V-01: PKCE for client-requested recovery links, and never
      // auto-consume a session from the URL on any route. The one
      // credential landing page (/set-password) parses the link
      // strictly (parseSetPasswordLink), confirms an identity change
      // before replacing an active session, and only then calls
      // setSession / exchangeCodeForSession / verifyOtp itself.
      // Admin-generated invitations still arrive as fragment tokens
      // with type=invite and are handled by that same path.
      flowType: "pkce",
      detectSessionInUrl: false,
    },
  });
  return client;
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
