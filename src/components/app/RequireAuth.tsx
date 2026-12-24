import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { LoadingState } from "@/components/app/states";
import { supabase } from "@/integrations/supabase/client";
import { createSessionIdentityTracker } from "@/lib/auth-flow";

/**
 * Last session identity seen by any gate mount, kept at module level so a
 * remount still detects an account switch that happened while the gate was
 * unmounted (e.g. sign-in from another tab while sitting on /login).
 */
const sessionIdentity = createSessionIdentityTracker();

/** Client-side session gate. The database (RLS/RPC) remains the real authority. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Sequence guard: each session source claims a generation when it
    // starts, so a slow getSession() result that resolves after a newer
    // auth event (sign-out, account switch) is ignored instead of
    // reviving the gate or kicking out a valid session.
    let latestGeneration = 0;

    // Cached data is not keyed by user: drop it on sign-out, expiry, or a
    // different person signing in, so one account never sees another's rows.
    const applySession = async (userId: string | null, generation: number) => {
      if (cancelled || generation !== latestGeneration) return;
      const identityChanged = sessionIdentity.observe(userId);
      if (!userId || identityChanged) {
        // Hide children immediately, before the async cache drop, so the
        // previous account's content never lingers on screen.
        setReady(false);
      }
      if (identityChanged) {
        await queryClient.cancelQueries();
        // Clear even if a newer event superseded this one meanwhile:
        // dropping the cache is always safe, leaving it is the leak.
        queryClient.clear();
      }
      if (cancelled || generation !== latestGeneration) return;
      if (!userId) {
        await navigate({ to: "/login", replace: true });
        return;
      }
      setReady(true);
    };

    const check = async () => {
      const generation = ++latestGeneration;
      try {
        const { data } = await supabase.auth.getSession();
        await applySession(data.session?.user.id ?? null, generation);
      } catch {
        await applySession(null, generation);
      }
    };
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const generation = ++latestGeneration;
      void applySession(session?.user.id ?? null, generation);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [navigate, queryClient]);

  if (!ready) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <LoadingState />
      </main>
    );
  }
  return <>{children}</>;
}
