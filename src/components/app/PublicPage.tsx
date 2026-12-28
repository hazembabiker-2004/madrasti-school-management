import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { ConnectionBanner } from "@/components/app/ConnectionState";
import { useConnection } from "@/lib/connection-context";
import { DaftarMascot, type DaftarPose } from "@/components/app/MosaicWelcome";
import { SpeechBubble, Squiggle, StampCircle, SudanFlag } from "@/components/app/notebook";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";

/**
 * Chrome for the public, signed-out pages (download, about, privacy,
 * developer): one register cover row on desktop — brand, the four
 * index tabs, language, sign-in — never two stacked bars. The tabs
 * stick out of the sheet like a paper register's thumb-tabs, each in
 * its own ink; the page you are on is stamped. Sign-in is disabled,
 * with the reason beside it, until the connection actually works.
 * Sub-text is large and dark enough for every age; every target is
 * at least 44px.
 */
export type PublicPageKey = "download" | "about" | "privacy" | "developer";

const PAGES: {
  key: PublicPageKey;
  to: "/download" | "/about" | "/privacy" | "/developer";
  tab: string;
}[] = [
  { key: "download", to: "/download", tab: "bg-chip-green text-chip-green-foreground" },
  { key: "about", to: "/about", tab: "bg-chip-amber text-chip-amber-foreground" },
  { key: "privacy", to: "/privacy", tab: "bg-chip-rose text-chip-rose-foreground" },
  { key: "developer", to: "/developer", tab: "bg-chip-blue text-chip-blue-foreground" },
];

function PublicNav({ current, label }: { current: PublicPageKey; label: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={label} className="flex flex-wrap items-end gap-1.5">
      {PAGES.map((page) => {
        const active = page.key === current;
        return (
          <Link
            key={page.key}
            to={page.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-full px-4 py-2 text-base transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-chip-green sm:px-4",
              page.tab,
              active
                ? "bg-primary font-bold text-primary-foreground shadow-[inset_0_-3px_0_var(--margin-red)]"
                : "font-medium hover:brightness-95",
            )}
          >
            {t(`public.nav.${page.key}`)}
          </Link>
        );
      })}
    </nav>
  );
}

export function PublicPage({
  current,
  title,
  intro,
  pose = "wave",
  children,
}: {
  current: PublicPageKey;
  title: string;
  intro: string;
  /** دفتر's gesture for this page of the register. */
  pose?: DaftarPose;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const lang = usePrefs((s) => s.lang);
  const setLang = usePrefs((s) => s.setLang);
  const connection = useConnection();
  const signInReady = connection.status === "ready";

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-base focus:font-semibold"
      >
        {t("common.skipToContent")}
      </a>
      <header className="bg-transparent">
        <div
          data-testid="public-header"
          className="mx-auto flex w-full max-w-[75rem] flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 sm:px-6 lg:flex-nowrap lg:gap-x-5"
        >
          <Link
            to="/about"
            className="inline-flex min-h-11 shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("public.nav.about")}
          >
            <Brand />
          </Link>
          <div className="order-3 w-full lg:order-none lg:w-auto">
            <PublicNav current={current} label={t("nav.primary")} />
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-2 pb-2 lg:pb-0">
            <Button
              type="button"
              variant="outline"
              className="min-h-11 text-base"
              aria-label={`${t("common.language")}: ${t("public.nav.switchLanguage")}`}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {t("public.nav.switchLanguage")}
            </Button>
            {signInReady ? (
              <Button asChild className="min-h-11 text-base">
                <Link to="/login">{t("public.nav.signIn")}</Link>
              </Button>
            ) : (
              <Button
                type="button"
                className="min-h-11 text-base"
                disabled
                aria-describedby="public-signin-note"
              >
                {connection.status === "checking"
                  ? t("public.nav.signInChecking")
                  : t("public.nav.signIn")}
              </Button>
            )}
          </div>
        </div>
        {!signInReady ? (
          <p
            id="public-signin-note"
            className="mx-auto w-full max-w-6xl px-4 pb-2 text-base font-medium text-stamp sm:px-6"
          >
            {t("connection.signInDisabled")}
          </p>
        ) : null}
      </header>
      <ConnectionBanner />

      <main
        id="public-main"
        tabIndex={-1}
        className="spiral-holes mx-auto w-full max-w-[75rem] flex-1 px-4 py-8 pe-6 sm:px-6 sm:py-10 sm:pe-8"
      >
        <div className="flex flex-wrap items-center gap-4 pb-2">
          <div className="relative shrink-0">
            <DaftarMascot pose={pose} className="size-20 shrink-0 sm:size-24" />
            <SpeechBubble className="absolute -top-3 start-full ms-1 whitespace-nowrap">
              {t("common.daftarName")}
            </SpeechBubble>
          </div>
          <div className="min-w-64 flex-1">
            <h1 className="text-[28px] font-extrabold leading-[34px] sm:text-4xl sm:leading-tight">
              {title}
            </h1>
            <Squiggle className="mt-1.5" />
            <p className="mt-3 max-w-3xl text-lg leading-9 text-foreground/85">{intro}</p>
          </div>
          <StampCircle className="hidden sm:grid">{t("common.sudanStamp")}</StampCircle>
        </div>
        <div className="mt-8 space-y-8">{children}</div>
      </main>

      <footer className="border-t border-line bg-paper-deep/60">
        <div className="mx-auto flex w-full max-w-[75rem] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-5 sm:px-6">
          <Brand />
          <p className="flex items-center gap-2 text-base text-foreground/80">
            <SudanFlag />
            {t("public.nav.footerNote")}
          </p>
          <div className="ms-auto">
            <PublicNav current={current} label={t("public.nav.footerNav")} />
          </div>
        </div>
      </footer>
    </div>
  );
}

/**
 * A sheet from the register: faint ruled rows, the fixed red margin,
 * an index tab naming the section, دفتر in the section's own pose.
 * `variant` breaks the identical-card rhythm: ledger rows, a ticket
 * stub, a cover sheet — same paper, different page of the register.
 */
export function NotebookSection({
  title,
  stamp,
  tab,
  pose,
  variant = "sheet",
  children,
}: {
  title: string;
  stamp?: string;
  /** Index-tab label sticking out of the sheet's top edge. */
  tab?: string;
  pose?: DaftarPose;
  variant?: "sheet" | "ledger" | "ticket" | "cover" | "margin-note";
  children: ReactNode;
}) {
  return (
    <section
      data-variant={variant}
      className={cn(
        "notebook-surface ruled-paper ledger-margin relative p-5 sm:p-7",
        variant === "ticket" && "border-dashed",
        variant === "cover" && "px-6 py-8 sm:px-10",
        variant === "margin-note" && "ms-0 rotate-[-0.4deg] sm:ms-10",
        variant === "ledger" && "p-0 sm:p-0",
      )}
    >
      {tab ? (
        <span className="index-tab absolute -top-4 start-6 bg-secondary px-3 py-1 text-sm font-bold text-foreground">
          {tab}
        </span>
      ) : null}
      <div className={cn(variant === "ledger" && "px-5 pt-5 sm:px-7 sm:pt-7")}>
        <div className="flex flex-wrap items-center gap-3">
          {pose ? <DaftarMascot pose={pose} className="size-14 shrink-0" /> : null}
          <div>
            <h2 className="text-xl font-bold leading-7">{title}</h2>
            <Squiggle className="mt-1 w-20" />
          </div>
          {stamp ? <StampBadge>{stamp}</StampBadge> : null}
        </div>
      </div>
      <div
        className={cn(
          "mt-3 space-y-3 text-base leading-8 text-foreground/85",
          variant === "ledger" && "mt-0 px-5 pb-5 sm:px-7 sm:pb-7",
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** A decided state, stamped: outline, stamp red, slight tilt. */
export function StampBadge({ children }: { children: ReactNode }) {
  return (
    <span className="stamp-outline stamp-in inline-block -rotate-6 bg-card px-3 py-1 text-sm font-bold text-stamp motion-reduce:animate-none">
      {children}
    </span>
  );
}

/** A margin sticker: dashed brass edge, warm paper, slight tilt. */
export function Sticker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "sticker inline-flex min-h-9 -rotate-6 items-center px-3 py-1 text-base font-semibold",
        className,
      )}
    >
      {children}
    </span>
  );
}
