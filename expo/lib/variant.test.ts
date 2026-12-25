import { describe, expect, it } from "bun:test";

import { PERFORMANCE_PROFILES, parseVariant, resolveVariant } from "./variant";

describe("parseVariant", () => {
  it("accepts exactly lite and modern", () => {
    expect(parseVariant("lite")).toBe("lite");
    expect(parseVariant("modern")).toBe("modern");
  });

  it("rejects absent, empty, cased, or unknown values", () => {
    expect(parseVariant(undefined)).toBeNull();
    expect(parseVariant("")).toBeNull();
    expect(parseVariant("Lite")).toBeNull();
    expect(parseVariant("full")).toBeNull();
  });
});

describe("resolveVariant release gate", () => {
  it("uses a valid flag on every platform", () => {
    expect(resolveVariant("lite", { isDev: false, platform: "android" })).toBe("lite");
    expect(resolveVariant("modern", { isDev: false, platform: "android" })).toBe("modern");
  });

  it("fails loudly in an Android release build without a valid flag", () => {
    expect(() => resolveVariant(undefined, { isDev: false, platform: "android" })).toThrow(
      /EXPO_PUBLIC_MADRASTI_VARIANT/,
    );
    expect(() => resolveVariant("full", { isDev: false, platform: "android" })).toThrow(
      /Refusing to guess/,
    );
    expect(() => resolveVariant("", { isDev: false, platform: "android" })).toThrow();
  });

  it("defaults to modern only in development, web and iOS", () => {
    expect(resolveVariant(undefined, { isDev: true, platform: "android" })).toBe("modern");
    expect(resolveVariant(undefined, { isDev: false, platform: "ios" })).toBe("modern");
    expect(resolveVariant(undefined, { isDev: false, platform: "web" })).toBe("modern");
  });
});

describe("PERFORMANCE_PROFILES", () => {
  it("lite shortens decorative motion; modern keeps it full", () => {
    expect(PERFORMANCE_PROFILES.lite.animationDurationScale).toBeLessThan(
      PERFORMANCE_PROFILES.modern.animationDurationScale,
    );
    expect(PERFORMANCE_PROFILES.modern.animationDurationScale).toBe(1);
  });
});
