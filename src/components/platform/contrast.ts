/**
 * WCAG contrast for a user-chosen hex colour. `readableTextOn` picks black
 * or white, whichever contrasts more; one of the two always reaches at
 * least ~4.58:1 against any background, so text over a school-chosen
 * branding colour stays AA-readable even for a near-white choice.
 * An invalid hex falls back to white text (callers sanitize the
 * background they actually paint).
 */
const relativeLuminance = (hex: string): number | null => {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const value = match[1] as string;
  const channel = (index: number) => {
    const srgb = parseInt(value.slice(index, index + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
};

export function contrastRatio(foreground: string, background: string): number {
  const fg = relativeLuminance(foreground);
  const bg = relativeLuminance(background);
  if (fg === null || bg === null) return 1;
  const [lighter, darker] = fg >= bg ? [fg, bg] : [bg, fg];
  return (lighter + 0.05) / (darker + 0.05);
}

export function readableTextOn(background: string): string {
  return contrastRatio("#000000", background) >= contrastRatio("#ffffff", background)
    ? "#000000"
    : "#ffffff";
}
