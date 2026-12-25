import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { LoadingState } from "@/components/app/states";
import { supabase } from "@/integrations/supabase/client";
import { createGenerationGuard, sessionIdentityTracker } from "@/lib/auth-flow";
import { setOfflineUser } from "@/lib/offline";

function cacheHasData(queryClient: QueryClient): boolean {
  return (
    queryClient.getQueryCache().getAll().length > 0 ||
    queryClient.getMutationCache().getAll().length > 0
  );
}

/** Client-side session gate. The database (RLS/RPC) remains the real authority. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Observations race: the initial getSession() snapshot may resolve
    // after a newer auth event. Each observation takes a generation token
    // when it starts; only the newest may touch the tracker, the cache,
    // visibility, or navigation.
    const guard = createGenerationGuard();

    const applySession = async (generation: number, userId: string | null) => {
      if (!guard.isCurrent(generation)) return;
      // The tracker lives outside this component, so a first mount after
      // an identity swap in another tab still compares against account A.
      const clear = sessionIdentityTracker.observe(userId, cacheHasData(queryClient));
      // Offline layer follows the same identity: a new user purges
      // the previous person's on-device cache/queue, sign-out purges
      // everything, and reads/queueing stay disabled until known.
      setOfflineUser(userId);
      if (!userId || clear) {
        // Hide the previous account's screens immediately, before the
        // async cancellation below gives them another frame on screen.
        setReady(false);
      }
      if (clear) {
        await queryClient.cancelQueries();
        // Clear even if a newer observation superseded this one (or the
        // component unmounted) while cancelling: dropping the cache is
        // always safe - it refetches under the current session - whereas
        // skipping it could leave the previous account's rows behind.
        // Only visibility and navigation below obey the generation guard.
        queryClient.clear();
        sessionIdentityTracker.confirmCleared();
      }
      if (!guard.isCurrent(generation)) return;
      if (!userId) {
        await navigate({ to: "/login", replace: true });
        return;
      }
      setReady(true);
    };

    const check = async () => {
      const generation = guard.next();
      try {
        const { data } = await supabase.auth.getSession();
        await applySession(generation, data.session?.user.id ?? null);
      } catch {
        await applySession(generation, null);
      }
    };
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      void applySession(guard.next(), session?.user.id ?? null);
    });
    return () => {
      guard.invalidate();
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
