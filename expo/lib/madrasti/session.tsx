import type { Session } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";

import { fetchContext, fetchPermissions, type Ctx, type Membership } from "./api";
import { can as canPerm, type Locale, type PermRow } from "./logic";
import { isConfigured, supabase } from "./supabase";

const ORG_KEY = "madrasti.org";
const LOCALE_KEY = "madrasti.locale";

async function readPref(key: string): Promise<string | null> {
  if (Platform.OS === "web") return null;
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writePref(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Preferences are best-effort; the session itself is stored separately.
  }
}

type SessionState = {
  ready: boolean;
  configured: boolean;
  session: Session | null;
  ctx: Ctx | null;
  org: Membership | null;
  perms: PermRow[];
  locale: Locale;
  error: boolean;
  can: (key: string) => boolean;
  setOrg: (org: Membership) => void;
  toggleLocale: () => void;
  reload: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [org, setOrgState] = useState<Membership | null>(null);
  const [perms, setPerms] = useState<PermRow[]>([]);
  const [locale, setLocale] = useState<Locale>("ar");
  const [error, setError] = useState(false);

  const loadContext = useCallback(async () => {
    setError(false);
    try {
      const next = await fetchContext();
      setCtx(next);
      const savedOrgId = await readPref(ORG_KEY);
      const active = next.memberships.filter((m) => m.status === "active");
      const chosen =
        active.find((m) => m.organization_id === savedOrgId) ??
        active[0] ??
        next.memberships[0] ??
        null;
      setOrgState(chosen);
      setPerms(chosen ? await fetchPermissions(chosen.organization_id) : []);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const savedLocale = await readPref(LOCALE_KEY);
      if (savedLocale === "en" || savedLocale === "ar") setLocale(savedLocale);
      const { data } = await supabase.auth.getSession();
      setSession(data.session);
      if (data.session && isConfigured) await loadContext();
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (next && isConfigured) void loadContext();
      if (!next) {
        setCtx(null);
        setOrgState(null);
        setPerms([]);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [loadContext]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      configured: isConfigured,
      session,
      ctx,
      org,
      perms,
      locale,
      error,
      can: (key) => canPerm(perms, key),
      setOrg: (next) => {
        setOrgState(next);
        void writePref(ORG_KEY, next.organization_id);
        void fetchPermissions(next.organization_id)
          .then(setPerms)
          .catch(() => setPerms([]));
      },
      toggleLocale: () => {
        const next: Locale = locale === "ar" ? "en" : "ar";
        setLocale(next);
        void writePref(LOCALE_KEY, next);
      },
      reload: loadContext,
      signOut: async () => {
        await supabase.auth.signOut();
      },
    }),
    [ready, session, ctx, org, perms, locale, error, loadContext],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
