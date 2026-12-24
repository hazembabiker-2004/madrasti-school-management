// Paper geometry, same as web (docs/design-system.md): 6px controls, 10px sheets.
// tailwind.config.ts maps them to rounded-control / -card / -hero. No bubble cards.
export const radius = { control: 6, card: 10, hero: 10 } as const;

// A corner inside another, inset by `inset`, stays concentric with it.
export function innerRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}
