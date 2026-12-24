import { z } from "zod";

// Shared form rules. Messages are translation keys (v.*), turned into text where the form shows them.
export const req = (min = 2, max = 120) =>
  z.string().trim().min(min, "v.required").max(max, "v.tooLong");
export const opt = (max = 200) => z.string().trim().max(max, "v.tooLong");
export const email = z.string().trim().toLowerCase().max(254, "v.tooLong").email("v.email");
export const optEmail = z.union([z.literal(""), email]);
export const shortCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,10}$/, "v.code");
export const optShortCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{0,10}$/, "v.code");
export const password = z.string().min(10, "v.password").max(72, "v.tooLong");
export const int = (min: number, max: number) =>
  z.coerce.number({ error: "v.number" }).int("v.number").min(min, "v.range").max(max, "v.range");
export const optInt = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
  z
    .number({ error: "v.number" })
    .int("v.number")
    .positive("v.number")
    .max(1_000_000, "v.range")
    .nullable(),
);
export const money = z.coerce
  .number({ error: "v.number" })
  .min(0, "v.range")
  .max(1_000_000_000, "v.range");
export const blankToNull = (v: string): string | null => (v.trim() === "" ? null : v.trim());
