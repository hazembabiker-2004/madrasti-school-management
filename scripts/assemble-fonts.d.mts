// Types for scripts/assemble-fonts.mjs, imported by vite.config.ts so
// every Vite entry point assembles the fonts before publicDir is copied.
export interface AssembledFont {
  target: string;
  sizeBytes: number;
  sha256: string;
}

export declare function assembleFonts(rootDir: string): AssembledFont[];
