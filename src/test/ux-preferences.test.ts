import { describe, expect, it } from "vitest";
import {
  DEFAULT_UX_PREFERENCES,
  UX_PREFERENCES_STORAGE_KEY,
  applyUxPreferences,
  effectiveUxPreferences,
  loadUxPreferences,
  normalizeUxPreferences,
  saveUxPreferences,
  updateUxPreferences,
  type UxPreferenceStorage,
} from "@/lib/ux/preferences";

function fakeStorage(initial: Record<string, string> = {}): UxPreferenceStorage & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("ux preferences loading", () => {
  it("defaults to normal font, no simple mode, no sun contrast", () => {
    expect(loadUxPreferences(fakeStorage())).toEqual(DEFAULT_UX_PREFERENCES);
    expect(loadUxPreferences(null)).toEqual(DEFAULT_UX_PREFERENCES);
  });

  it("round-trips a saved choice", () => {
    const storage = fakeStorage();
    const prefs = { fontSize: "xlarge", simpleMode: true, sunContrast: true } as const;
    expect(saveUxPreferences(prefs, storage)).toBe(true);
    expect(loadUxPreferences(storage)).toEqual(prefs);
  });

  it("falls back per field on corrupt or foreign stored values", () => {
    const corrupt = fakeStorage({ [UX_PREFERENCES_STORAGE_KEY]: "{not json" });
    expect(loadUxPreferences(corrupt)).toEqual(DEFAULT_UX_PREFERENCES);
    const partial = fakeStorage({
      [UX_PREFERENCES_STORAGE_KEY]: JSON.stringify({
        fontSize: "huge",
        simpleMode: "yes",
        sunContrast: true,
      }),
    });
    // The one valid field survives; the invalid ones take defaults.
    expect(loadUxPreferences(partial)).toEqual({
      fontSize: "normal",
      simpleMode: false,
      sunContrast: true,
    });
    expect(normalizeUxPreferences(null)).toEqual(DEFAULT_UX_PREFERENCES);
    expect(normalizeUxPreferences("large")).toEqual(DEFAULT_UX_PREFERENCES);
  });

  it("never throws when storage itself throws, and reports failed saves", () => {
    const hostile: UxPreferenceStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => undefined,
    };
    expect(loadUxPreferences(hostile)).toEqual(DEFAULT_UX_PREFERENCES);
    expect(saveUxPreferences(DEFAULT_UX_PREFERENCES, hostile)).toBe(false);
    expect(saveUxPreferences(DEFAULT_UX_PREFERENCES, null)).toBe(false);
  });

  it("update merges, validates, persists, and reports persistence", () => {
    const storage = fakeStorage();
    const first = updateUxPreferences(DEFAULT_UX_PREFERENCES, { fontSize: "large" }, storage);
    expect(first).toEqual({
      preferences: { fontSize: "large", simpleMode: false, sunContrast: false },
      persisted: true,
    });
    const second = updateUxPreferences(first.preferences, { sunContrast: true }, storage);
    expect(loadUxPreferences(storage)).toEqual(second.preferences);
  });
});

describe("effective ux preferences", () => {
  it("maps font steps to 100/115/130 percent", () => {
    expect(effectiveUxPreferences({ ...DEFAULT_UX_PREFERENCES }).fontScalePercent).toBe(100);
    expect(
      effectiveUxPreferences({ fontSize: "large", simpleMode: false, sunContrast: false })
        .fontScalePercent,
    ).toBe(115);
    expect(
      effectiveUxPreferences({ fontSize: "xlarge", simpleMode: false, sunContrast: false })
        .fontScalePercent,
    ).toBe(130);
  });

  it("simple mode raises the font floor and widens touch targets", () => {
    const simple = effectiveUxPreferences({
      fontSize: "normal",
      simpleMode: true,
      sunContrast: false,
    });
    expect(simple.effectiveFontSize).toBe("large");
    expect(simple.fontScalePercent).toBe(115);
    expect(simple.touchMin).toBe("3.25rem");
    expect(simple.hideSecondary).toBe(true);
    // The stored choice is untouched, so leaving simple mode restores it.
    expect(simple.fontSize).toBe("normal");
    const simpleXlarge = effectiveUxPreferences({
      fontSize: "xlarge",
      simpleMode: true,
      sunContrast: false,
    });
    expect(simpleXlarge.effectiveFontSize).toBe("xlarge");
  });
});

describe("applyUxPreferences", () => {
  it("sets attributes, variables, and root font size", () => {
    const root = document.createElement("html");
    applyUxPreferences({ fontSize: "xlarge", simpleMode: true, sunContrast: false }, root);
    expect(root.dataset["uxFontSize"]).toBe("xlarge");
    expect(root.dataset["uxSimple"]).toBe("true");
    expect(root.dataset["uxContrast"]).toBe("normal");
    expect(root.style.fontSize).toBe("130%");
    expect(root.style.getPropertyValue("--ux-font-scale")).toBe("1.3");
    expect(root.style.getPropertyValue("--ux-touch-min")).toBe("3.25rem");
    expect(root.style.getPropertyValue("--background")).toBe("");
  });

  it("sun mode forces a light high-contrast palette and removes it cleanly", () => {
    const root = document.createElement("html");
    applyUxPreferences({ fontSize: "normal", simpleMode: false, sunContrast: true }, root);
    expect(root.dataset["uxContrast"]).toBe("sun");
    expect(root.style.colorScheme).toBe("light");
    expect(root.style.getPropertyValue("--background")).toBe("oklch(1 0 0)");
    expect(root.style.getPropertyValue("--foreground")).toBe("oklch(0.13 0.01 160)");
    expect(root.style.getPropertyValue("--muted-foreground")).not.toBe("");
    applyUxPreferences(DEFAULT_UX_PREFERENCES, root);
    expect(root.dataset["uxContrast"]).toBe("normal");
    expect(root.style.getPropertyValue("--background")).toBe("");
    expect(root.style.getPropertyValue("--foreground")).toBe("");
    expect(root.style.fontSize).toBe("100%");
  });

  it("is a no-op without a root (server render)", () => {
    expect(applyUxPreferences(DEFAULT_UX_PREFERENCES, null).fontScalePercent).toBe(100);
  });
});
