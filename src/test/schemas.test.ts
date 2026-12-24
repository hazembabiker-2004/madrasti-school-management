import { describe, expect, it } from "vitest";
import {
  blankToNull,
  email,
  int,
  money,
  opt,
  optEmail,
  optInt,
  optShortCode,
  password,
  req,
  shortCode,
} from "@/lib/schemas";

// Shared form rules: messages are translation keys, values are trimmed and
// bounded before anything reaches the API. These bounds mirror the SQL
// checks; loosening one here without the database is a defect.
describe("shared form schemas", () => {
  it("trims and bounds required text", () => {
    expect(req().parse("  مدرسة النور  ")).toBe("مدرسة النور");
    expect(req().safeParse(" x ").success).toBe(false);
    expect(req(2, 3).safeParse("abcd").success).toBe(false);
    expect(opt(3).parse("  ab ")).toBe("ab");
    expect(opt(3).safeParse("abcd").success).toBe(false);
  });

  it("normalizes email and allows an empty optional email", () => {
    expect(email.parse("  Owner@Example.COM ")).toBe("owner@example.com");
    expect(email.safeParse("not-an-email").success).toBe(false);
    expect(optEmail.parse("")).toBe("");
    expect(optEmail.safeParse("nope").success).toBe(false);
  });

  it("bounds short codes to ten alphanumeric characters", () => {
    expect(shortCode.parse(" A1 ")).toBe("A1");
    expect(shortCode.safeParse("").success).toBe(false);
    expect(shortCode.safeParse("has-dash").success).toBe(false);
    expect(shortCode.safeParse("ABCDEFGHIJK").success).toBe(false);
    expect(optShortCode.parse("")).toBe("");
    expect(optShortCode.safeParse("has space").success).toBe(false);
  });

  it("bounds passwords to the Supabase-compatible window (minimum 10)", () => {
    expect(password.parse("1234567890")).toBe("1234567890");
    expect(password.safeParse("123456789").success).toBe(false);
    expect(password.safeParse("12345678").success).toBe(false);
    expect(password.safeParse("short").success).toBe(false);
    expect(password.safeParse("x".repeat(73)).success).toBe(false);
  });

  it("coerces bounded integers and rejects fractions", () => {
    expect(int(1, 12).parse("6")).toBe(6);
    expect(int(1, 12).safeParse(0).success).toBe(false);
    expect(int(1, 12).safeParse(13).success).toBe(false);
    expect(int(1, 12).safeParse(1.5).success).toBe(false);
    expect(int(1, 12).safeParse("abc").success).toBe(false);
  });

  it("treats blank optional integers as null and caps the rest", () => {
    expect(optInt.parse("")).toBeNull();
    expect(optInt.parse(null)).toBeNull();
    expect(optInt.parse(undefined)).toBeNull();
    expect(optInt.parse("42")).toBe(42);
    expect(optInt.safeParse(0).success).toBe(false);
    expect(optInt.safeParse(1_000_001).success).toBe(false);
  });

  it("bounds money to non-negative finite amounts", () => {
    expect(money.parse("1500.50")).toBe(1500.5);
    expect(money.parse(0)).toBe(0);
    expect(money.safeParse(-1).success).toBe(false);
    expect(money.safeParse("abc").success).toBe(false);
  });

  it("maps blank text to null", () => {
    expect(blankToNull("   ")).toBeNull();
    expect(blankToNull("  قيمة ")).toBe("قيمة");
  });
});
