/** Pastel chip tones from the 16 reference sheets (tokens in styles.css). */
export type PastelTone = "green" | "rose" | "amber" | "blue" | "lavender" | "sand" | "orange";

export const PASTEL_TONES: PastelTone[] = [
  "green",
  "blue",
  "amber",
  "lavender",
  "rose",
  "sand",
  "orange",
];

const PASTEL_CLASS: Record<PastelTone, string> = {
  green: "bg-chip-green text-chip-green-foreground",
  rose: "bg-chip-rose text-chip-rose-foreground",
  amber: "bg-chip-amber text-chip-amber-foreground",
  blue: "bg-chip-blue text-chip-blue-foreground",
  lavender: "bg-chip-lavender text-chip-lavender-foreground",
  sand: "bg-chip-sand text-chip-sand-foreground",
  orange: "bg-chip-orange text-chip-orange-foreground",
};

export function pastelClass(tone: PastelTone): string {
  return PASTEL_CLASS[tone];
}

/** Deterministic pastel for a row/avatar, from its stable key. */
export function pastelFor(key: string): PastelTone {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return PASTEL_TONES[hash % PASTEL_TONES.length] ?? "green";
}
