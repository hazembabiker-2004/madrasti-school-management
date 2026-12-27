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
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import appCss from "../styles.css?url";
import { DaftarMascot, OpeningSplash } from "@/components/app/MosaicWelcome";
import { FirstRunWelcome } from "@/components/app/WelcomeFlow";
import { LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import {
  ensureSupabaseConfig,
  hasBuildSupabaseConfig,
} from "@/integrations/supabase/runtime-config";
import { shouldBlockForConfig } from "@/lib/public-config";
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
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="notebook-surface ledger-margin max-w-md px-8 py-8 text-center">
        <DaftarMascot className="mx-auto size-20" />
        <h1 className="mt-2 text-5xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">{t("errors.notFoundTitle")}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("errors.notFoundBody")}</p>
        <Button asChild className="mt-6">
          <Link to="/">{t("common.goHome")}</Link>
        </Button>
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
      { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#f6f1e7" },
      { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#141a17" },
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
      // No third-party fonts: Google Fonts disclosed visitor IPs on
      // sign-in/recovery pages. Local/system stack in styles.css
      // until self-hosted woff2 files land with pinned hashes.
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

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const hydrate = usePrefs((s) => s.hydrate);
  const href = useRouterState({ select: (s) => s.location.href });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Hydrated = ready: the opening mosaic leaves as soon as the app
  // is up; before sign-in it assembles «مدرستي», after sign-in the
  // cached institution name. Server snapshot keeps it shown in SSR.
  const ready = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  useEffect(() => {
    hydrate();
    // Client-only and production/HTTPS-gated inside; SSR never sees it.
    registerServiceWorker();
  }, [hydrate]);
  // When build-time VITE_* config is absent (hosting carries only
  // server-side names), fetch the runtime public config before gated
  // routes touch the lazy supabase client. Public pages never wait,
  // and a failed fetch still renders the outlet so the honest config
  // alert / public pages stay reachable.
  const [configSettled, setConfigSettled] = useState(hasBuildSupabaseConfig);
  useEffect(() => {
    if (configSettled) return;
    let cancelled = false;
    void ensureSupabaseConfig().then(() => {
      if (!cancelled) setConfigSettled(true);
    });
    return () => {
      cancelled = true;
    };
  }, [configSettled]);
  // Credential parameters belong on /set-password only, where that
  // page parses and scrubs them itself. On every other route — on
  // first load and after each navigation — strip them from the
  // address bar and history before they can leak via Referer or a
  // shared screenshot/link. detectSessionInUrl is off, so nothing
  // legitimate consumes a credential from any other route's URL.
  useEffect(() => {
    scrubCredentialUrlAnyPath();
  }, [href]);
  return (
    <QueryClientProvider client={queryClient}>
      <OpeningSplash ready={ready} />
      <FirstRunWelcome enabled={pathname !== "/set-password" && pathname !== "/captcha"} />
      {shouldBlockForConfig(pathname, hasBuildSupabaseConfig(), configSettled) ? (
        <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
          <LoadingState />
        </main>
      ) : (
        <Outlet />
      )}
    </QueryClientProvider>
  );
}
