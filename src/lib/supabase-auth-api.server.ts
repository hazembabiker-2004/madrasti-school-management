// madrasti-api-contract: maintained in this repository; extend behavior in app code.
import { createClient } from "@supabase/supabase-js";

import { assertSupabaseProject } from "@/integrations/supabase/project-guard";

function bearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.split(".").length === 3 ? token : null;
}

export async function authenticateApiRequest(request: Request, allowAnonymous = false) {
  const token = bearerToken(request);
  let userId: string | null = null;
  if (token) {
    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY");
    assertSupabaseProject({
      url,
      key,
      expectedProjectRef:
        process.env["SUPABASE_PROJECT_REF"]?.trim() ||
        process.env["VITE_EXPECTED_SUPABASE_PROJECT_REF"],
      production: process.env["NODE_ENV"] === "production",
    });
    const supabase = createClient(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.auth.getClaims(token);
    if (data?.claims?.sub && !error) {
      userId = data.claims.sub;
    } else if (!allowAnonymous) {
      return null;
    }
    // A public operation serves public data, so a lapsed session on the phone runs it as a caller without one.
  }
  if (!userId && !allowAnonymous) return null;
  return { userId, getDataAccessToken: async () => token };
}
