import { createContext, createElement, useContext, type ReactNode } from "react";

import type { Locale } from "./logic";

/**
 * One direction system for the whole app, decided by the app locale
 * alone — never by the device.
 *
 * Before this module two systems fought: rows were reversed by hand
 * (`row-reverse` for Arabic) while the register card's margin rule
 * used the logical `borderStartWidth`, which follows the device's
 * I18nManager direction. On an Arabic app on an English device (or
 * the reverse) the red margin landed on the wrong edge, and rows
 * could invert twice.
 *
 * The unified contract:
 * - The root (Stack content, tab bar, every Screen) carries
 *   `direction: "rtl" | "ltr"` from the app locale. Yoga then lays
 *   `flexDirection: "row"` from the reading start, so rows are
 *   always plain "row" — no hand reversal, no double inversion.
 * - Text alignment and writing direction are physical values derived
 *   from the same locale.
 * - The notebook margin rule is a physical edge (`marginEdge`):
 *   right for Arabic, left for English, regardless of device.
 * - `deviceIsRTL` is accepted only so tests can prove it is ignored:
 *   Arabic×Arabic device, Arabic×English device and
 *   English×Arabic device all resolve from the locale alone. No
 *   I18nManager.allowRTL/forceRTL is used, so changing language in
 *   the app never needs a restart to flip layout.
 */
export type Direction = {
  locale: Locale;
  isRTL: boolean;
  direction: "rtl" | "ltr";
  row: { flexDirection: "row" };
  align: { textAlign: "right" | "left" };
  writing: { writingDirection: "rtl" | "ltr" };
  marginEdge: "right" | "left";
};

export function resolveDirection(locale: Locale, _deviceIsRTL?: boolean): Direction {
  const isRTL = locale === "ar";
  return {
    locale,
    isRTL,
    direction: isRTL ? "rtl" : "ltr",
    row: { flexDirection: "row" },
    align: { textAlign: isRTL ? "right" : "left" },
    writing: { writingDirection: isRTL ? "rtl" : "ltr" },
    marginEdge: isRTL ? "right" : "left",
  };
}

const DirectionContext = createContext<Direction>(resolveDirection("ar"));

export function DirectionProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return createElement(DirectionContext.Provider, { value: resolveDirection(locale) }, children);
}

export function useDirection(): Direction {
  return useContext(DirectionContext);
}
