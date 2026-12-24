import type { Locale } from "@/lib/madrasti/logic";

/**
 * Native has no document element; the root carries the app locale's
 * direction (lib/madrasti/direction.ts). The web sibling announces the
 * locale on <html> instead. Metro picks document-locale.web.ts on web.
 */
export function applyDocumentLocale(_locale: Locale): void {}
