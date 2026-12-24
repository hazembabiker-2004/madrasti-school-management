import type { Session } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";

import { claimInvitations, fetchContext, fetchPermissions, type Ctx, type Membership } from "./api";
import { applyDocumentLocale } from "./document-locale";
import { DirectionProvider } from "./direction";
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

  // Generation guard: context loads, org switches, and auth changes race
  // each other (a slow fetchPermissions for org A must never land after
  // the user switched to org B). Every commit checks it is still the
  // latest generation, and ctx/org/perms are committed together in one
  // render — never a new org paired with the previous org's permissions.
  const generation = useRef(0);
  const sessionUserId = useRef<string | null>(null);

  const loadContext = useCallback(async () => {
    const gen = ++generation.current;
    setError(false);
    try {
      const next = await fetchContext();
      const savedOrgId = await readPref(ORG_KEY);
      const active = next.memberships.filter((m) => m.status === "active");
      const chosen =
        active.find((m) => m.organization_id === savedOrgId) ??
        active[0] ??
        next.memberships[0] ??
        null;
      const nextPerms = chosen ? await fetchPermissions(chosen.organization_id) : [];
      if (generation.current !== gen) return;
      setCtx(next);
      setOrgState(chosen);
      setPerms(nextPerms);
    } catch {
      if (generation.current === gen) setError(true);
    }
  }, []);

  useEffect(() => {
    applyDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    void (async () => {
      const savedLocale = await readPref(LOCALE_KEY);
      if (savedLocale === "en" || savedLocale === "ar") setLocale(savedLocale);
      const { data } = await supabase.auth.getSession();
      sessionUserId.current = data.session?.user.id ?? null;
      setSession(data.session);
      if (data.session && isConfigured) {
        // A restored session (e.g. after setting a password from an invite
        // link) claims pending invitations before context loads, so the
        // first frame already shows the claimed memberships.
        await claimInvitations(data.session.user);
        await loadContext();
      }
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      // A different user (or sign-out) invalidates the previous context in
      // the same commit as the session change; a token refresh for the
      // same user keeps it, so the UI does not flicker every hour.
      if (sessionUserId.current !== (next?.user.id ?? null)) {
        sessionUserId.current = next?.user.id ?? null;
        generation.current += 1;
        setCtx(null);
        setOrgState(null);
        setPerms([]);
      }
      setSession(next);
      if (next && isConfigured) {
        // Fresh sign-ins claim invitations first (confirmed email only);
        // token refreshes for the same user skip straight to context.
        if (event === "SIGNED_IN") {
          void claimInvitations(next.user).then(loadContext);
        } else {
          void loadContext();
        }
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
        const gen = ++generation.current;
        // Fail closed while permissions load: the new org is committed
        // with no permissions, never with the previous org's.
        setOrgState(next);
        setPerms([]);
        void writePref(ORG_KEY, next.organization_id);
        void fetchPermissions(next.organization_id)
          .then((nextPerms) => {
            if (generation.current === gen) setPerms(nextPerms);
          })
          .catch(() => {
            if (generation.current === gen) setPerms([]);
          });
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

  return (
    <SessionContext.Provider value={value}>
      <DirectionProvider locale={locale}>{children}</DirectionProvider>
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
