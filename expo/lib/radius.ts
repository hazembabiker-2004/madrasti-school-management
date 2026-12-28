// Notebook geometry from the 16 reference images (SPEC §5): 14px
// controls/buttons/inputs, 18px cards, 22px hero sheets/dialogs.
// tailwind.config.ts maps them to rounded-control / -card / -hero.
export const radius = { control: 14, card: 18, hero: 22 } as const;

// A corner inside another, inset by `inset`, stays concentric with it.
export function innerRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}
