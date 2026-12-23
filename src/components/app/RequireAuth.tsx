import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { LoadingState } from "@/components/app/states";
import { supabase } from "@/integrations/supabase/client";

/** Client-side session gate. The database (RLS/RPC) remains the real authority. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (cancelled) return;
        if (!data.session) {
          await navigate({ to: "/login", replace: true });
          return;
        }
        setReady(true);
      } catch {
        if (!cancelled) await navigate({ to: "/login", replace: true });
      }
    };
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session && !cancelled) void navigate({ to: "/login", replace: true });
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [navigate]);

  if (!ready) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <LoadingState />
      </main>
    );
  }
  return <>{children}</>;
}
