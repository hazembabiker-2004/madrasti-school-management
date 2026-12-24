/**
 * Builds the <style> body for chart color variables. Config keys and colors
 * can originate from organization branding (user input), so both pass an
 * allowlist before they reach dangerouslySetInnerHTML: anything that could
 * break out of the declaration (;, }, <, url(...)) is dropped, not escaped.
 */

const SAFE_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const SAFE_COLOR =
  /^(#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|var\(--[A-Za-z0-9_-]+\)|[a-zA-Z]{3,20})$/;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type ChartColorEntry = { color?: string; theme?: Record<string, string> };

export function chartStyleCss(
  id: string,
  config: Record<string, ChartColorEntry>,
  themes: Record<string, string>,
): string {
  if (!SAFE_ID.test(id)) return "";
  const entries = Object.entries(config).filter(
    ([key, item]) => SAFE_KEY.test(key) && (item.theme || item.color),
  );
  return Object.entries(themes)
    .map(([theme, prefix]) => {
      const declarations = entries
        .map(([key, item]) => {
          const color = item.theme?.[theme] || item.color;
          return color && SAFE_COLOR.test(color.trim())
            ? `  --color-${key}: ${color.trim()};`
            : null;
        })
        .filter((line): line is string => line !== null);
      return declarations.length
        ? `${prefix} [data-chart=${id}] {\n${declarations.join("\n")}\n}`
        : "";
    })
    .filter(Boolean)
    .join("\n");
}
