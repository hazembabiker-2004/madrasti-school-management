import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { DaftarMascot, MosaicName, type DaftarPose } from "@/components/app/MosaicWelcome";
import { SpeechBubble, Squiggle } from "@/components/app/notebook";
import { Button } from "@/components/ui/button";
import { trapTabWithin } from "@/lib/focus-trap";
import { hasSeenWelcome, markWelcomeSeen } from "@/lib/mosaic";
import { cn } from "@/lib/utils";

/**
 * First-run welcome pages: دفتر introduces the register, one idea per
 * page, in the «دفتر المدرسة» paper language — ruled rows, the red
 * margin line, the stamp. Original SVG gestures only; no copied
 * character, no generic onboarding template. Shown once on this
 * device (local storage), skippable from every page, and never again
 * after finishing or skipping. All copy lives in src/locales
 * (welcome.*), Arabic first with full English, like every surface.
 */

type WelcomePage = {
  pose: DaftarPose;
  /** Locale keys under welcome.* (page1Title/page1Body, ...). */
  titleKey: string;
  bodyKey: string;
  /** Ruled register rows drawn beside دفتر: check, stamp, or plain. */
  rows: ("check" | "stamp" | "plain")[];
};

const PAGES: WelcomePage[] = [
  {
    pose: "wave",
    titleKey: "welcome.page1Title",
    bodyKey: "welcome.page1Body",
    rows: ["plain", "plain", "plain"],
  },
  {
    pose: "point",
    titleKey: "welcome.page2Title",
    bodyKey: "welcome.page2Body",
    rows: ["check", "check", "plain"],
  },
  {
    pose: "stamp",
    titleKey: "welcome.page3Title",
    bodyKey: "welcome.page3Body",
    rows: ["plain", "stamp", "plain"],
  },
  {
    pose: "carry",
    titleKey: "welcome.page4Title",
    bodyKey: "welcome.page4Body",
    rows: ["check", "stamp", "check"],
  },
];

/** Ruled register rows beside دفتر; decoration, hidden from AT. */
function RegisterRows({ rows }: { rows: WelcomePage["rows"] }) {
  return (
    <svg viewBox="0 0 120 72" aria-hidden="true" className="w-28 shrink-0 sm:w-36">
      <rect
        x="4"
        y="4"
        width="112"
        height="64"
        rx="4"
        strokeWidth="2.4"
        className="fill-card stroke-foreground"
      />
      <path d="M96 4v64" strokeWidth="2.4" className="stroke-stamp" />
      {rows.map((row, i) => {
        const y = 20 + i * 18;
        return (
          <g key={i}>
            <path
              d={`M14 ${y}h64`}
              strokeWidth="2.4"
              strokeLinecap="round"
              className="stroke-muted-foreground/60"
            />
            {row === "check" ? (
              <path
                d={`M82 ${y - 1}l3.5 3.5L92 ${y - 6}`}
                fill="none"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="stroke-primary"
              />
            ) : row === "stamp" ? (
              <rect
                x="80"
                y={y - 7}
                width="13"
                height="10"
                rx="2"
                fill="none"
                strokeWidth="2"
                className="stroke-stamp"
                transform={`rotate(-8 86 ${y - 2})`}
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function WelcomeFlow({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const page = PAGES[index] as WelcomePage;
  const last = index === PAGES.length - 1;

  // Each page is announced by its heading; focus follows the idea.
  useEffect(() => {
    headingRef.current?.focus();
  }, [index]);

  const finish = () => {
    markWelcomeSeen();
    onDone();
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("welcome.label")}
      data-testid="welcome-flow"
      data-page={index + 1}
      className="spiral-holes fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto px-4 py-8 pe-6 print:hidden"
      onKeyDown={(event) => {
        if (event.key === "Escape") finish();
        else if (event.key === "Tab" && dialogRef.current)
          trapTabWithin(event.nativeEvent, dialogRef.current);
      }}
    >
      <section className="notebook-surface ruled-paper ledger-margin w-full max-w-lg px-6 py-8 sm:px-10">
        <div className="flex items-end justify-center gap-4" aria-hidden>
          <span className="relative">
            <DaftarMascot pose={page.pose} className="size-28 sm:size-32" />
            <SpeechBubble className="absolute -top-3 start-full ms-1 whitespace-nowrap">
              {t("common.daftarHello")}
            </SpeechBubble>
          </span>
          <RegisterRows rows={page.rows} />
        </div>
        <p className="mt-6 text-center text-base text-muted-foreground">
          <MosaicName name={t("welcome.brand")} />
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="mt-2 text-center text-[28px] font-extrabold leading-[34px] outline-none"
        >
          {t(page.titleKey)}
        </h1>
        <Squiggle className="mx-auto mt-2" />
        <p className="mx-auto mt-3 max-w-md text-center text-lg leading-9 text-foreground/85">
          {t(page.bodyKey)}
        </p>

        <div
          role="progressbar"
          aria-label={t("welcome.progress", { done: index + 1, total: PAGES.length })}
          aria-valuemin={1}
          aria-valuemax={PAGES.length}
          aria-valuenow={index + 1}
          className="mt-8 flex items-center justify-center gap-1.5"
        >
          {PAGES.map((_, i) => (
            <span
              key={i}
              aria-hidden
              className={cn(
                "h-2.5 rounded-full transition-all duration-300 motion-reduce:transition-none",
                i === index
                  ? "w-8 bg-primary"
                  : i < index
                    ? "w-2.5 bg-primary-bright"
                    : "w-2.5 bg-paper-deep",
              )}
            />
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button
            size="lg"
            className="min-h-[54px] min-w-40 text-[17px]"
            onClick={() => (last ? finish() : setIndex(index + 1))}
          >
            {last ? t("welcome.start") : t("welcome.next")}
          </Button>
          {index > 0 ? (
            <Button
              variant="outline"
              size="lg"
              className="min-h-11"
              onClick={() => setIndex(index - 1)}
            >
              {t("welcome.back")}
            </Button>
          ) : null}
          {!last ? (
            <Button variant="ghost" size="lg" className="min-h-11" onClick={finish}>
              {t("welcome.skip")}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/**
 * Gate: renders the welcome pages only on this device's first run.
 * Decided after mount (storage is client-only), so SSR and hydration
 * agree; `enabled` keeps credential routes (set-password, captcha)
 * free of the overlay without marking it seen.
 */
export function FirstRunWelcome({
  enabled = true,
  force = false,
}: {
  enabled?: boolean;
  /** `?welcome=1` replay: visible and testable even after seen, and
      never hidden behind a connection-error state underneath. */
  force?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  // Storage is client-only: the server snapshot says "seen" so SSR
  // and hydration agree, then the real flag decides after mount.
  const seen = useSyncExternalStore(
    () => () => undefined,
    hasSeenWelcome,
    () => true,
  );
  if ((seen && !force) || dismissed || !enabled) return null;
  return <WelcomeFlow onDone={() => setDismissed(true)} />;
}
