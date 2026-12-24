import type { Locale } from "@/lib/madrasti/logic";

/**
 * Expo web export (output "single") ships `<html lang="en">` with no
 * direction, so the Arabic-first app would be announced as English at the
 * document level even though every screen draws RTL by locale. Announce
 * the real locale and base direction on <html>.
 */
export function applyDocumentLocale(locale: Locale): void {
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
}
