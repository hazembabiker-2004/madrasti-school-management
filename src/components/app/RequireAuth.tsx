import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { LoadingState } from "@/components/app/states";
import { supabase } from "@/integrations/supabase/client";
import { sessionIdentityChanged } from "@/lib/auth-flow";

/** Client-side session gate. The database (RLS/RPC) remains the real authority. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const userIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    // Cached data is not keyed by user: drop it on sign-out, expiry, or a
    // different person signing in, so one account never sees another's rows.
    const applySession = async (userId: string | null) => {
      if (sessionIdentityChanged(userIdRef.current, userId)) {
        userIdRef.current = userId;
        await queryClient.cancelQueries();
        queryClient.clear();
      }
      if (cancelled) return;
      if (!userId) {
        setReady(false);
        await navigate({ to: "/login", replace: true });
        return;
      }
      setReady(true);
    };

    const check = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!cancelled) await applySession(data.session?.user.id ?? null);
      } catch {
        if (!cancelled) await applySession(null);
      }
    };
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) void applySession(session?.user.id ?? null);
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
