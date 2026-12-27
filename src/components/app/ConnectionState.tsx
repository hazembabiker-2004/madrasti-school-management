import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot, MosaicProgress } from "@/components/app/MosaicWelcome";
import { Button } from "@/components/ui/button";
import { useConnection, type ConnectionReason } from "@/lib/connection-context";
import { cn } from "@/lib/utils";

const PUBLIC_LINKS = [
  ["/about", "public.nav.about"],
  ["/download", "public.nav.download"],
  ["/privacy", "public.nav.privacy"],
  ["/developer", "public.nav.developer"],
] as const;

export function PublicPageLinks({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("public.nav.footerNav")} className={cn("flex flex-wrap gap-2", className)}>
      {PUBLIC_LINKS.map(([to, key], i) => (
        <Link
          key={to}
          to={to}
          className={cn(
            "index-tab inline-flex min-h-11 items-center px-4 py-2 text-base font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            i % 2 === 0 ? "bg-accent/60" : "bg-secondary/70",
          )}
        >
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}

/** Retry with the progress living inside the button itself. */
export function ConnectionRetryButton({
  retrying,
  onRetry,
  className,
}: {
  retrying: boolean;
  onRetry: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      size="lg"
      className={cn("relative min-h-12 min-w-44 overflow-hidden text-base", className)}
      disabled={retrying}
      aria-busy={retrying || undefined}
      onClick={onRetry}
    >
      {retrying ? (
        <span aria-hidden="true" className="absolute inset-0 overflow-hidden">
          <span className="download-row-waiting absolute inset-y-0 start-0 w-1/3 bg-primary-foreground/25 motion-reduce:animate-none" />
        </span>
      ) : null}
      <span className="relative">
        {retrying ? t("connection.retrying") : t("connection.retry")}
      </span>
    </Button>
  );
}

/**
 * The full connection-error page: دفتر tripped over its own pencil,
 * the reason in human words, a real retry, the public pages still
 * open, and sign-in plainly disabled until the connection returns.
 */
export function ConnectionErrorPage({
  reason,
  retrying,
  onRetry,
}: {
  reason: ConnectionReason;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <main
      data-testid="connection-error"
      className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6"
    >
      <section className="notebook-surface ruled-paper ledger-margin px-6 py-8 sm:px-10">
        <div className="flex flex-wrap items-center gap-5">
          <DaftarMascot pose="trip" className="daftar-trip size-28 sm:size-32" />
          <div className="min-w-56 flex-1">
            <h1 className="text-3xl font-bold leading-tight">{t("connection.title")}</h1>
            <p role="alert" className="mt-3 text-lg leading-9 text-foreground/85">
              {t(reason === "offline" ? "connection.offlineReason" : "connection.serverReason")}
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <ConnectionRetryButton retrying={retrying} onRetry={onRetry} />
          <Button
            type="button"
            size="lg"
            variant="outline"
            className="min-h-12 text-base"
            disabled
            aria-describedby="connection-signin-note"
          >
            {t("public.nav.signIn")}
          </Button>
        </div>
        <p id="connection-signin-note" className="mt-3 text-base font-medium text-stamp">
          {t("connection.signInDisabled")}
        </p>
        {retrying ? <MosaicProgress label={t("connection.retrying")} className="mt-4" /> : null}

        <div className="double-rule mt-8 pt-5">
          <p className="text-base leading-8 text-foreground/85">{t("connection.publicPages")}</p>
          <PublicPageLinks className="mt-3" />
        </div>
      </section>
    </main>
  );
}

/** Brief first-entry wait: mosaic دفتر, and a way out immediately. */
export function ConnectionCheckingPage({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <main
      data-testid="connection-checking"
      className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6"
    >
      <section className="notebook-surface ruled-paper ledger-margin px-6 py-8 text-center sm:px-10">
        <DaftarMascot className="daftar-draw mx-auto size-24" />
        <p role="status" className="mt-4 text-lg leading-9 text-foreground/85">
          {t("connection.checking")}
        </p>
        <MosaicProgress label={t("connection.checking")} className="mt-4 justify-center" />
        {children}
        <div className="mt-6">
          <Button asChild variant="outline" size="lg" className="min-h-12 text-base">
            <Link to="/about">{t("connection.skipWaiting")}</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}

/**
 * Strip on public pages while the connection is down: the page works,
 * sign-in is paused, retry is one tap — دفتر, small, in the margin.
 */
export function ConnectionBanner() {
  const { t } = useTranslation();
  const connection = useConnection();
  if (connection.status !== "unavailable") return null;
  return (
    <div data-testid="connection-banner" className="border-b border-border bg-secondary/60">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-6">
        <DaftarMascot pose="trip" className="size-11" />
        <p role="status" className="min-w-56 flex-1 text-base leading-7 text-foreground">
          {t("connection.banner")}
        </p>
        <ConnectionRetryButton
          retrying={connection.retrying}
          onRetry={connection.retry}
          className="min-h-11 min-w-36"
        />
      </div>
    </div>
  );
}
