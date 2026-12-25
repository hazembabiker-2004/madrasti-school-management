import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/app/Brand";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";

/**
 * Chrome for the public, signed-out pages (download, about, privacy,
 * developer): the register cover header with Brand, language switch and
 * sign-in, the four-page index, and a footer repeating those links.
 * «دفتر المدرسة» throughout: paper ground, sheet surfaces, the red
 * margin line, the brass double rule under the heading, and a stamp
 * outline marking the page you are on — no generic landing-page chrome.
 */
export type PublicPageKey = "download" | "about" | "privacy" | "developer";

const PAGES: { key: PublicPageKey; to: "/download" | "/about" | "/privacy" | "/developer" }[] = [
  { key: "download", to: "/download" },
  { key: "about", to: "/about" },
  { key: "privacy", to: "/privacy" },
  { key: "developer", to: "/developer" },
];

function PublicNav({ current, label }: { current: PublicPageKey; label: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {PAGES.map((page) => {
        const active = page.key === current;
        return (
          <Link
            key={page.key}
            to={page.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "stamp-outline font-bold text-stamp"
                : "font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground",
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
  children,
}: {
  current: PublicPageKey;
  title: string;
  intro: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const lang = usePrefs((s) => s.lang);
  const setLang = usePrefs((s) => s.setLang);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:font-semibold"
      >
        {t("common.skipToContent")}
      </a>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
          <Link
            to="/about"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("public.nav.about")}
          >
            <Brand />
          </Link>
          <div className="ms-auto flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              aria-label={`${t("common.language")}: ${t("public.nav.switchLanguage")}`}
              onClick={() => setLang(lang === "ar" ? "en" : "ar")}
            >
              {t("public.nav.switchLanguage")}
            </Button>
            <Button asChild className="min-h-11">
              <Link to="/login">{t("public.nav.signIn")}</Link>
            </Button>
          </div>
          <div className="w-full">
            <PublicNav current={current} label={t("nav.primary")} />
          </div>
        </div>
      </header>

      <main
        id="public-main"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="double-rule pb-5">
          <h1 className="text-3xl font-bold leading-tight">{title}</h1>
          <p className="mt-3 max-w-3xl text-base leading-8 text-muted-foreground">{intro}</p>
        </div>
        <div className="mt-8 space-y-6">{children}</div>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-5 sm:px-6">
          <Brand />
          <p className="text-sm text-muted-foreground">{t("public.nav.footerNote")}</p>
          <div className="ms-auto">
            <PublicNav current={current} label={t("public.nav.footerNav")} />
          </div>
        </div>
      </footer>
    </div>
  );
}

/** A sheet from the register: notebook surface with the red margin line. */
export function NotebookSection({
  title,
  stamp,
  children,
}: {
  title: string;
  stamp?: string;
  children: ReactNode;
}) {
  return (
    <section className="notebook-surface ledger-margin p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold leading-snug">{title}</h2>
        {stamp ? <StampBadge>{stamp}</StampBadge> : null}
      </div>
      <div className="mt-3 space-y-3 text-base leading-8 text-muted-foreground">{children}</div>
    </section>
  );
}

/** A decided state, stamped: outline, stamp red, slight tilt. */
export function StampBadge({ children }: { children: ReactNode }) {
  return (
    <span className="stamp-outline stamp-in inline-block -rotate-2 px-2 py-0.5 text-xs font-bold text-stamp">
      {children}
    </span>
  );
}
