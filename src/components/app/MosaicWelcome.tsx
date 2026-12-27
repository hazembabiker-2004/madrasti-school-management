import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import {
  mosaicTiles,
  prefersReducedMotion,
  splashHoldMs,
  SPLASH_MAX_MS,
  useKnownOrgName,
} from "@/lib/mosaic";
import { cn } from "@/lib/utils";

/**
 * «دفتر» — the register itself, waving from the margin rule.
 *
 * An original mascot for Madrasti, drawn from the same paper artefacts as
 * the rest of the identity: an open attendance register (two leaves, the
 * spine, the red margin line, ruled rows), a stamp-red cheek, and a
 * pencil arm raised in greeting. It is three strokes and a smile, not a
 * copied character and not a generic gradient blob: it stays legible at
 * 40px on a weak phone and costs one inline SVG, so it works offline
 * and adds nothing to the bundle but its own paths.
 */
export type DaftarPose = "wave" | "point" | "stamp" | "carry" | "trip";

export function DaftarMascot({
  className,
  pose = "wave",
}: {
  className?: string;
  /** Original register gestures for the welcome pages; wave is the greeting. */
  pose?: DaftarPose;
}) {
  return (
    <svg
      viewBox="0 0 96 96"
      aria-hidden="true"
      data-pose={pose}
      className={cn("daftar-mascot size-16 shrink-0", className)}
    >
      {/* Pencil arm: waves in greeting, points at the register rows,
          presses the stamp, or carries the day's sheet. Static poses
          are plain transforms, so reduced motion needs no special case. */}
      <g
        className={pose === "wave" ? "daftar-wave" : undefined}
        transform={
          pose === "point"
            ? "rotate(38 74 58)"
            : pose === "stamp"
              ? "rotate(62 74 58)"
              : pose === "carry"
                ? "rotate(88 74 58)"
                : pose === "trip"
                  ? "rotate(128 74 58)"
                  : undefined
        }
      >
        <path
          d="M74 58 L88 34"
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          className="stroke-primary"
        />
        <path d="M88 34 l3.5-8 2.5 8.5z" className="fill-brass" />
        <path d="M91.5 26 l1.2-3.4 1 3.6z" className="fill-foreground" />
      </g>
      {/* The open register: two leaves and the spine. */}
      <path
        d="M48 22c-6.5-4-14-5.2-22-4v52c8-1.2 15.5 0 22 4 6.5-4 14-5.2 22-4V18c-8-1.2-15.5 0-22 4z"
        fill="none"
        strokeWidth="4"
        strokeLinejoin="round"
        pathLength={1}
        className="fill-card stroke-foreground"
      />
      <path
        d="M48 22v52"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="stroke-brass"
      />
      {/* Red margin line on the reading-start leaf, as in every register. */}
      <path
        d="M64 19.5v49"
        strokeWidth="2.6"
        strokeLinecap="round"
        pathLength={1}
        className="stroke-stamp"
      />
      {/* Ruled rows under the face. */}
      <path
        d="M31 62h11M54 62h11M31 68h11M54 68h11"
        strokeWidth="2.4"
        strokeLinecap="round"
        className="stroke-muted-foreground/60"
      />
      {/* Eyes and smile: the دفتر is pleased to see you. */}
      <circle cx="39" cy="40" r="3.2" className="fill-foreground" />
      <circle cx="57" cy="40" r="3.2" className="fill-foreground" />
      {pose === "trip" ? null : (
        <path
          d="M42 50c2 2.4 10 2.4 12 0"
          fill="none"
          strokeWidth="3.2"
          strokeLinecap="round"
          className="stroke-foreground"
        />
      )}
      {/* Stamp-red cheek: the school stamp, kept rare and friendly. */}
      <circle cx="33" cy="49" r="3.4" className="fill-stamp/70" />
      <circle cx="63" cy="49" r="3.4" className="fill-stamp/70" />
      {pose === "stamp" ? (
        <g className="stamp-in">
          <rect
            x="58"
            y="58"
            width="17"
            height="11"
            rx="2"
            fill="none"
            strokeWidth="2.2"
            className="stroke-stamp"
            transform="rotate(-8 66 63)"
          />
          <path
            d="M62 63.5l3 3 5.5-6"
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            className="stroke-stamp"
          />
        </g>
      ) : null}
      {pose === "carry" ? (
        <g>
          <rect
            x="66"
            y="52"
            width="20"
            height="26"
            rx="2"
            strokeWidth="2.4"
            className="fill-card stroke-primary"
          />
          <path
            d="M70 60h12M70 66h12M70 72h7"
            strokeWidth="2.2"
            strokeLinecap="round"
            className="stroke-muted-foreground/70"
          />
          <path d="M72 52v-3h8v3" fill="none" strokeWidth="2.4" className="stroke-brass" />
        </g>
      ) : null}
      {pose === "point" ? (
        <path
          d="M31 62l3.5 3.5L41 59"
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-primary"
        />
      ) : null}
      {pose === "trip" ? (
        <g>
          {/* The pencil, dropped on the floor; دفتر is sheepish, not hurt. */}
          <path
            d="M18 88l20-4"
            fill="none"
            strokeWidth="4.5"
            strokeLinecap="round"
            className="stroke-primary"
          />
          <path d="M38 84l6-1-4.5 4z" className="fill-brass" />
          {/* A wavy mouth and one raised brow: "oops". */}
          <path
            d="M42 52c2-2 4 2 6 0s4 2 6 0"
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            className="stroke-foreground"
          />
          <path
            d="M34 32l9-3M53 29l9 3"
            fill="none"
            strokeWidth="2.6"
            strokeLinecap="round"
            className="stroke-foreground"
          />
          {/* Motion arcs where the stumble happened. */}
          <path
            d="M14 66c-3 4-3 9 0 13M82 66c3 4 3 9 0 13"
            fill="none"
            strokeWidth="2.4"
            strokeLinecap="round"
            className="stroke-brass"
          />
        </g>
      ) : null}
      {/* Feet: two register tabs. */}
      <path
        d="M36 76v6M60 76v6"
        strokeWidth="4.5"
        strokeLinecap="round"
        className="stroke-primary"
      />
    </svg>
  );
}

/**
 * The organization name assembling tile by tile, like mosaic pieces set
 * into the register cover. Each tile flies in from a deterministic offset
 * (same name, same dance — no randomness between renders), settles with a
 * soft overshoot, and stays put. Pure CSS transforms on inline spans:
 * compositor-only, no layout thrash, and the global reduced-motion rule
 * in styles.css collapses it to an instant, still-legible name.
 * Screen readers hear the whole name once; the tiles are decoration.
 */
export function MosaicName({ name, className }: { name: string; className?: string }) {
  // Animate per word, not per letter: inline-block letters would break
  // Arabic joining and render the institution name disconnected.
  const tiles = mosaicTiles(name).join("").split(" ").filter(Boolean);
  return (
    <span role="img" aria-label={name} className={cn("mosaic-name", className)}>
      {tiles.map((tile, i) => {
        const angle = Math.sin(i * 2.399963) * 1.4;
        const dist = 14 + ((i * 7) % 13);
        const style = {
          "--mosaic-dx": `${Math.round(Math.cos(angle) * dist)}px`,
          "--mosaic-dy": `${Math.round(Math.sin(angle) * dist - 10)}px`,
          "--mosaic-rot": `${Math.round(Math.sin(i * 1.7) * 16)}deg`,
          animationDelay: `${Math.min(i * 36, 720)}ms`,
        } as CSSProperties;
        return (
          <span key={i} aria-hidden="true" className="mosaic-tile" style={style}>
            {tile}
            {i < tiles.length - 1 ? "\u00A0" : ""}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Welcome/loading greeting: دفتر waves, the organization name assembles
 * as mosaic, then the person's data follows. Used at app open, on every
 * loading surface (compact), and as the dashboard's welcome sheet.
 */
export function WelcomeMosaic({
  orgName: orgNameProp,
  greeting,
  hint,
  compact = false,
  draw = false,
  className,
}: {
  orgName?: string | undefined;
  greeting?: string | undefined;
  hint?: string | undefined;
  compact?: boolean;
  /** The mosaic finishes drawing دفتر stroke by stroke (splash). */
  draw?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const knownOrg = useKnownOrgName();
  const name = orgNameProp ?? knownOrg ?? t("common.appName");
  return (
    <div
      className={cn(
        "notebook-surface ledger-margin flex items-center gap-4 print:hidden",
        compact ? "px-4 py-3" : "px-6 py-6",
        className,
      )}
    >
      <DaftarMascot className={cn(compact ? "size-11" : "size-20", draw && "daftar-draw")} />
      <div className="min-w-0">
        {greeting ? (
          <p className={cn("text-muted-foreground", compact ? "text-sm" : "text-base")}>
            {greeting}
          </p>
        ) : null}
        <p
          className={cn(
            "truncate font-bold leading-snug text-primary",
            compact ? "text-lg" : "text-3xl",
          )}
        >
          <MosaicName name={name} />
        </p>
        {hint ? (
          <p className={cn("text-muted-foreground", compact ? "text-sm" : "mt-1 text-base")}>
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Loading/sync progress in the same mosaic language: register tiles
 * fill as work lands. With a truthful percent it is a real
 * progressbar; without one it pulses indeterminately and invents no
 * number. Transform/opacity/background only — cheap on a weak phone.
 */
export function MosaicProgress({
  percent,
  label,
  className,
}: {
  /** 0..100 when known from real counts; omit for indeterminate. */
  percent?: number | undefined;
  label: string;
  className?: string;
}) {
  const tiles = 8;
  const filled =
    percent === undefined ? 0 : Math.round((Math.min(100, Math.max(0, percent)) / 100) * tiles);
  return (
    <div
      role="progressbar"
      aria-label={label}
      {...(percent === undefined
        ? {}
        : { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(percent) })}
      className={cn("flex items-center gap-1 print:hidden", className)}
    >
      {Array.from({ length: tiles }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className={cn(
            "h-2.5 w-4 rounded-[2px] border border-border transition-colors duration-300 motion-reduce:transition-none",
            percent === undefined
              ? "animate-pulse bg-primary/40 motion-reduce:animate-none"
              : i < filled
                ? "bg-primary"
                : "bg-muted",
          )}
          style={percent === undefined ? { animationDelay: `${i * 90}ms` } : undefined}
        />
      ))}
    </div>
  );
}

/**
 * The opening greeting, first thing on site open: دفتر waves while
 * «مدرستي» assembles as mosaic — or, once signed in, the institution
 * name from the local cache (useKnownOrgName never fetches and never
 * shows a previous session's school). Pure inline SVG/CSS, so it
 * works offline from the service-worker shell. It leaves as soon as
 * the app reports ready (after the tiles settle; instantly under
 * reduced motion) and never stays past SPLASH_MAX_MS. It does not
 * trap input: pointer events pass through while it fades.
 */
export function OpeningSplash({ ready, onDone }: { ready: boolean; onDone?: () => void }) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<"shown" | "leaving" | "gone">("shown");
  const mountedAt = useRef<number | null>(null);

  useEffect(() => {
    mountedAt.current ??= Date.now();
    if (phase !== "shown") return;
    const elapsed = Date.now() - mountedAt.current;
    const hold = splashHoldMs(prefersReducedMotion());
    const leaveIn = ready ? Math.max(0, hold - elapsed) : Math.max(0, SPLASH_MAX_MS - elapsed);
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      setPhase("leaving");
      fadeTimer = setTimeout(() => setPhase("gone"), prefersReducedMotion() ? 0 : 280);
    }, leaveIn);
    return () => {
      clearTimeout(timer);
      if (fadeTimer) clearTimeout(fadeTimer);
    };
  }, [ready, phase]);

  const skip = () => {
    setPhase("gone");
    onDone?.();
  };
  if (phase === "gone") return null;
  return (
    <div
      data-testid="opening-splash"
      role="status"
      aria-label={t("common.loading")}
      className={cn(
        "pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background px-4 transition-opacity duration-300 motion-reduce:transition-none print:hidden",
        phase === "leaving" && "opacity-0",
      )}
    >
      <div className="w-full max-w-md">
        <WelcomeMosaic
          greeting={t("common.welcomeMosaic")}
          hint={t("common.tagline")}
          draw
          className="justify-center"
        />
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={skip}
            className="pointer-events-auto inline-flex min-h-11 items-center rounded-md border border-border bg-card px-5 py-2 text-base font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("connection.skipSplash")}
          </button>
        </div>
      </div>
    </div>
  );
}
