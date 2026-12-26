import { createClient } from "@supabase/supabase-js";

import { createAuthStorage } from "@/lib/device-security";
import { assertSupabaseProject, resolveServerSupabaseUrl } from "./project-guard";
import type { Database } from "./types";

/**
 * Public-client key guard (pentest3 #8). The project guard rejects the
 * new sb_secret_ form, but a legacy service_role key is an opaque-looking
 * JWT whose payload carries role=service_role -- configured by mistake as
 * the publishable key it would ship full RLS-bypassing access in the
 * bundle. Decode the JWT payload (no signature check: this is a
 * configuration sanity gate, not authentication) and accept only
 * sb_publishable_ keys or legacy JWTs whose role is exactly "anon".
 * Anything else -- service_role, authenticated, a missing/unknown role,
 * a malformed JWT, or an unrecognized format -- fails fast before
 * createClient, so the wrong key is never used. Keep the Expo copy
 * (expo/lib/madrasti/key-guard.ts) identical: Metro cannot import from
 * src/, so the guard is duplicated by design.
 */
function decodeJwtPayload(segment: string): Record<string, unknown> | null {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let bits = 0;
  let value = 0;
  let text = "";
  for (const char of segment) {
    const index = alphabet.indexOf(char);
    if (index < 0) return null;
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      text += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function assertPublicSupabaseKey(key: string): void {
  if (key.startsWith("sb_publishable_") && key.length > "sb_publishable_".length) return;
  const parts = key.split(".");
  if (parts.length === 3 && parts.every((part) => part.length > 0)) {
    const role = decodeJwtPayload(parts[1] as string)?.["role"];
    if (role === "anon") return;
    throw new Error(
      "A legacy Supabase JWT key that is not the anon key was configured for a public " +
        "client (service_role keys bypass Row Level Security). Use the publishable/anon " +
        "key in browser/mobile builds; service-role keys are server-only.",
    );
  }
  throw new Error(
    "The Supabase key configured for a public client is not a publishable (sb_publishable_…) " +
      "or legacy anon key. Refusing to start; fix the Supabase environment configuration.",
  );
}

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
  // Use import.meta.env for client-side (Vite build-time replacement)
  // Fall back to process.env for SSR (server-side rendering)
  const serverEnv = typeof process === "undefined" ? undefined : process.env;
  const SUPABASE_URL = import.meta.env["VITE_SUPABASE_URL"] || serverEnv?.["SUPABASE_URL"];
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || serverEnv?.["SUPABASE_PUBLISHABLE_KEY"];

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    const message = `Missing Supabase environment variable(s): ${missing.join(", ")}. Set them in the environment configuration.`;
    console.error(`[Supabase] ${message}`);
    throw new Error(message);
  }

  assertPublicSupabaseKey(SUPABASE_PUBLISHABLE_KEY);
  assertSupabaseProject({ url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY });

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
