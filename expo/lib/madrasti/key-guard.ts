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
 * createClient, so the wrong key is never used. Keep the web copy
 * (src/integrations/supabase/client.ts) identical: Metro cannot import
 * from src/, so the guard is duplicated by design.
 *
 * This lives in its own dependency-free module (no react-native or
 * Supabase imports) so tests can import the real guard directly,
 * without loading supabase.ts -- whose module mock in the screen tests
 * would otherwise shadow it.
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
