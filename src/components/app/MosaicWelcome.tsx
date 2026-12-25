import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { mosaicTiles, useKnownOrgName } from "@/lib/mosaic";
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
export function DaftarMascot({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 96 96"
      aria-hidden="true"
      className={cn("daftar-mascot size-16 shrink-0", className)}
    >
      {/* Pencil arm, raised in greeting; waves only when motion is welcome. */}
      <g className="daftar-wave">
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
        className="fill-card stroke-foreground"
      />
      <path d="M48 22v52" strokeWidth="3" strokeLinecap="round" className="stroke-brass" />
      {/* Red margin line on the reading-start leaf, as in every register. */}
      <path d="M64 19.5v49" strokeWidth="2.6" strokeLinecap="round" className="stroke-stamp" />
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
      <path
        d="M42 50c2 2.4 10 2.4 12 0"
        fill="none"
        strokeWidth="3.2"
        strokeLinecap="round"
        className="stroke-foreground"
      />
      {/* Stamp-red cheek: the school stamp, kept rare and friendly. */}
      <circle cx="33" cy="49" r="3.4" className="fill-stamp/70" />
      <circle cx="63" cy="49" r="3.4" className="fill-stamp/70" />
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
  className,
}: {
  orgName?: string | undefined;
  greeting?: string | undefined;
  hint?: string | undefined;
  compact?: boolean;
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
      <DaftarMascot className={compact ? "size-11" : "size-20"} />
      <div className="min-w-0">
        {greeting ? (
          <p className={cn("text-muted-foreground", compact ? "text-xs" : "text-sm")}>{greeting}</p>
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
          <p className={cn("text-muted-foreground", compact ? "text-xs" : "mt-1 text-sm")}>
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}
