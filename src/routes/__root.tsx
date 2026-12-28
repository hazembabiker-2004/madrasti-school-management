import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  ScriptOnce,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import appCss from "../styles.css?url";
import { ConnectionCheckingPage, ConnectionErrorPage } from "@/components/app/ConnectionState";
import { ConnectionContext, type ConnectionReason } from "@/lib/connection-context";
import { DaftarMascot, OpeningSplash } from "@/components/app/MosaicWelcome";
import { Squiggle, StampCircle } from "@/components/app/notebook";
import { Home, Search } from "lucide-react";
import { FirstRunWelcome } from "@/components/app/WelcomeFlow";
import { Button } from "@/components/ui/button";
import {
  ensureSupabaseConfig,
  hasBuildSupabaseConfig,
} from "@/integrations/supabase/runtime-config";
import {
  hasSeenSplashThisSession,
  hasSeenWelcome,
  isSplashEntryPath,
  isWelcomeForced,
  markSplashSeenThisSession,
} from "@/lib/mosaic";
import { connectionGate, type ConnectionStatus } from "@/lib/public-config";
import { CREDENTIAL_SCRUB_BOOT_SCRIPT, scrubCredentialUrlAnyPath } from "@/lib/device-security";
import "@/lib/i18n";
import { usePrefs } from "@/lib/prefs";
import { registerServiceWorker } from "@/lib/pwa";

function NotFoundComponent() {
  const { t } = useTranslation();
  // A credential pasted onto a dead route is scrubbed even though
  // the root component (and its navigation scrub) never mounts here.
  useEffect(() => {
    scrubCredentialUrlAnyPath();
  }, []);
  return (
    <div className="spiral-holes flex min-h-screen items-center justify-center px-4 pe-6">
      <div className="relative w-full max-w-md px-4 py-8 text-center">
        <h1 className="font-display text-[96px] font-extrabold leading-none text-ink-navy">404</h1>
        <Squiggle className="mx-auto mt-2 w-44" />
        <div className="relative mx-auto mt-4 w-fit">
          <DaftarMascot pose="search" className="size-36" />
          <StampCircle tone="red" className="absolute -start-16 bottom-0 size-20">
            {t("errors.notFoundStamp")}
          </StampCircle>
        </div>
        <h2 className="mt-4 text-2xl font-extrabold">{t("errors.notFoundTitle")}</h2>
        <p className="mt-2 text-base leading-7 text-muted-foreground">{t("errors.notFoundBody")}</p>
        <Button asChild size="lg" className="mt-6 min-h-[54px] px-8 text-[17px]">
          <Link to="/">
            <Home className="size-5" aria-hidden />
            {t("common.goHome")}
          </Link>
        </Button>
        <p className="mt-4">
          <Link
            to="/developer"
            className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline"
          >
            <Search className="size-4" aria-hidden />
            {t("errors.notFoundSupport")}
          </Link>
        </p>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  useEffect(() => {
    console.error(error);
    // Same dead-end scrub as the 404 above: an error boundary must
    // not leave token_hash/code/state in the address bar.
    scrubCredentialUrlAnyPath();
  }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="notebook-surface ledger-margin max-w-md px-8 py-8 text-center">
        <DaftarMascot className="mx-auto size-20" />
        <h1 className="mt-2 text-xl font-semibold text-foreground">{t("errors.pageErrorTitle")}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("errors.pageErrorBody")}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            {t("common.retry")}
          </Button>
          <Button asChild variant="outline">
            <a href="/">{t("common.goHome")}</a>
          </Button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // viewport-fit=cover is what makes env(safe-area-inset-*) non-zero
      // on notched phones; the pt-safe/pb-safe utilities depend on it.
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "color-scheme", content: "light dark" },
      // Browser chrome matches the paper / night-ink grounds in styles.css.
      { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#fbf3df" },
      { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#15211b" },
      { title: "مدرستي | Madrasti" },
      { name: "description", content: "منصة عربية لإدارة المدارس والمؤسسات التعليمية." },
      { property: "og:title", content: "مدرستي | Madrasti" },
      { property: "og:description", content: "منصة عربية لإدارة المدارس والمؤسسات التعليمية." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      // Defense in depth with the Referrer-Policy header: credential
      // URLs must not reach any subresource request as Referer.
      { name: "referrer", content: "no-referrer" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
      // Self-hosted subset fonts only (public/fonts/, assembled from
      // fonts-src/ text parts, OFL-1.1): no
      // third-party font host sees visitor IPs on sign-in/recovery
      // pages. Preload the two weights every page paints first —
      // Plex 400 body and Kufi 800 headings; 500/600/700 load on use
      // via @font-face in styles.css.
      {
        rel: "preload",
        href: "/fonts/ibm-plex-sans-arabic-400.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        href: "/fonts/noto-kufi-arabic-800.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// Applied before first paint so a saved English/dark/reading-comfort preference never
// flashes Arabic/light while SSR hydrates. Mirrors usePrefs.hydrate:
// same storage keys, same system-scheme fallback, storage failures
// ignored. The React store re-applies the identical values on mount.
const PREFS_BOOT_SCRIPT = `(function(){try{var lang=localStorage.getItem("madrasti.lang")==="en"?"en":"ar";var saved=localStorage.getItem("madrasti.theme");var dark=saved==="dark"||(saved!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var root=document.documentElement;root.lang=lang;root.dir=lang==="ar"?"rtl":"ltr";root.classList.toggle("dark",dark);root.style.colorScheme=dark?"dark":"light";var ux=null;try{ux=JSON.parse(localStorage.getItem("madrasti.ux.v1")||"null");}catch(e2){}if(ux&&typeof ux==="object"){var simple=ux.simpleMode===true;var size=ux.fontSize==="xlarge"?"xlarge":ux.fontSize==="large"||simple?"large":"normal";root.dataset.uxFontSize=size;root.dataset.uxSimple=simple?"true":"false";root.dataset.uxContrast=ux.sunContrast===true?"sun":"normal";root.style.fontSize=size==="xlarge"?"130%":size==="large"?"115%":"100%";if(ux.sunContrast===true)root.style.colorScheme="light";}}catch(e){}})();`;

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* ScriptOnce stamps the request CSP nonce and removes itself
            after running, so production script-src needs no
            'unsafe-inline' for the pre-paint preference boot. */}
        {/* Credential scrub before the bundle: a failed/offline load
            must not leave token_hash/code/state in the URL. Stashes
            the set-password link / captcha state in page memory. */}
        <ScriptOnce>{CREDENTIAL_SCRUB_BOOT_SCRIPT}</ScriptOnce>
        <ScriptOnce>{PREFS_BOOT_SCRIPT}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

// First-entry greeting decision, cached for the page's lifetime so
// later navigation (or a re-render) can never re-greet.
let splashDecision: boolean | null = null;

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const hydrate = usePrefs((s) => s.hydrate);
  const href = useRouterState({ select: (s) => s.location.href });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.searchStr });
  useEffect(() => {
    hydrate();
    // Client-only and production/HTTPS-gated inside; SSR never sees it.
    registerServiceWorker();
  }, [hydrate]);

  /* Connection state, shared with every page. A build-time config
     that passes the public guards is ready at once; an absent or
     invalid one falls through to the runtime public config fetch.
     Public pages render immediately either way — no loading gate in
     front of a page that needs no connection — while gated pages
     wait briefly, then meet the full دفتر connection-error page
     (sign-in disabled) instead of a dead form. Retry really
     re-checks, and the browser coming back online retries alone. */
  const [status, setStatus] = useState<ConnectionStatus>(
    hasBuildSupabaseConfig() ? "ready" : "checking",
  );
  const [reason, setReason] = useState<ConnectionReason>("server");
  const [retrying, setRetrying] = useState(false);
  const checkingRef = useRef(false);

  const settle = useCallback((ok: boolean) => {
    if (ok) {
      setStatus("ready");
    } else {
      setReason(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "server");
      setStatus("unavailable");
    }
  }, []);

  // First check: state settles only when the fetch answers.
  useEffect(() => {
    if (hasBuildSupabaseConfig()) return;
    let cancelled = false;
    void ensureSupabaseConfig().then((ok) => {
      if (!cancelled) settle(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [settle]);

  const retry = useCallback(() => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setRetrying(true);
    void ensureSupabaseConfig()
      .then(settle)
      .finally(() => {
        checkingRef.current = false;
        setRetrying(false);
      });
  }, [settle]);

  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    const onOnline = () => {
      if (statusRef.current === "unavailable") retry();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [retry]);

  /* First entry only: the welcome pages on a device's first run
     (or ?welcome=1, so they stay testable), otherwise the short
     mosaic greeting once per session on entry routes — never in
     front of a public page, never over the welcome pages, and the
     welcome pages render above any connection-error state. */
  const welcomeEnabled = pathname !== "/set-password" && pathname !== "/captcha";
  const welcomeForced = isWelcomeForced(search);
  // Decided once, on first entry; later navigation never re-greets.
  // The server snapshot is "no greeting" so SSR and hydration agree;
  // the client snapshot reads the session flag exactly once.
  const splashWanted = useSyncExternalStore(
    () => () => undefined,
    () => {
      splashDecision ??=
        !(welcomeEnabled && (welcomeForced || !hasSeenWelcome())) &&
        isSplashEntryPath(pathname) &&
        !hasSeenSplashThisSession();
      return splashDecision;
    },
    () => false,
  );
  const [splashDismissed, setSplashDismissed] = useState(false);
  useEffect(() => {
    if (splashWanted) markSplashSeenThisSession();
  }, [splashWanted]);
  const splash = splashWanted && !splashDismissed;

  // Credential parameters belong on /set-password only, where that
  // page parses and scrubs them itself. On every other route — on
  // first load and after each navigation — strip them from the
  // address bar and history before they can leak via Referer or a
  // shared screenshot/link. detectSessionInUrl is off, so nothing
  // legitimate consumes a credential from any other route's URL.
  useEffect(() => {
    scrubCredentialUrlAnyPath();
  }, [href]);

  const gate = connectionGate(pathname, status);
  return (
    <QueryClientProvider client={queryClient}>
      <ConnectionContext.Provider value={{ status, reason, retrying, retry }}>
        {splash ? <OpeningSplash ready onDone={() => setSplashDismissed(true)} /> : null}
        <FirstRunWelcome enabled={welcomeEnabled} force={welcomeForced} />
        {gate === "checking" ? (
          <ConnectionCheckingPage />
        ) : gate === "connection-error" ? (
          <ConnectionErrorPage reason={reason} retrying={retrying} onRetry={retry} />
        ) : (
          <Outlet />
        )}
      </ConnectionContext.Provider>
    </QueryClientProvider>
  );
}
