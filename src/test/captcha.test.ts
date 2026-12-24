import { describe, expect, it } from "vitest";

import { captchaOptions, parseCaptchaConfig } from "@/lib/captcha";

describe("parseCaptchaConfig", () => {
  it("is off when neither variable is set, so sign-in is unchanged", () => {
    expect(parseCaptchaConfig(undefined, undefined)).toEqual({ kind: "off" });
    expect(parseCaptchaConfig("", "")).toEqual({ kind: "off" });
    expect(parseCaptchaConfig("  ", "  ")).toEqual({ kind: "off" });
  });

  it("accepts both supported providers with a site key", () => {
    expect(parseCaptchaConfig("hcaptcha", "site-key")).toEqual({
      kind: "on",
      config: { provider: "hcaptcha", siteKey: "site-key" },
    });
    expect(parseCaptchaConfig(" Turnstile ", " site-key ")).toEqual({
      kind: "on",
      config: { provider: "turnstile", siteKey: "site-key" },
    });
  });

  it("treats a half-set or unknown configuration as broken, not off", () => {
    expect(parseCaptchaConfig("hcaptcha", "")).toEqual({ kind: "invalid" });
    expect(parseCaptchaConfig("", "site-key")).toEqual({ kind: "invalid" });
    expect(parseCaptchaConfig("recaptcha", "site-key")).toEqual({ kind: "invalid" });
  });
});

describe("captchaOptions", () => {
  it("omits the option entirely without a token", () => {
    expect(captchaOptions(null)).toBeUndefined();
    expect(captchaOptions("")).toBeUndefined();
  });

  it("passes the token through when present", () => {
    expect(captchaOptions("token-1")).toEqual({ captchaToken: "token-1" });
  });
});
