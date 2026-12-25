// Compatibility shim only. The one canonical Expo Supabase client lives in
// lib/madrasti/supabase.ts (chunked SecureStore session storage, project
// guard, placeholder when unconfigured). This path used to construct a
// second client with an incompatible session-storage format under the same
// default storage key, so activating it would corrupt the live session.
// It now re-exports the canonical client; do not add createClient here.
import { supabase as canonical } from "../../lib/madrasti/supabase";

// The canonical client is already typed with the generated Database types.
export const supabase = canonical;
