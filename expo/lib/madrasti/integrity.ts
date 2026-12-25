// Environment-integrity signals for the app shell: is this running on
// a real device, in a development build, or inside Expo Go / a dev
// client instead of the production build?
//
// Honest limits, stated plainly so nobody over-trusts this file:
// - These are environment signals only. Root / jailbreak detection
//   without a dedicated native library is unreliable (trivially
//   spoofed, prone to false positives), so this module does NOT claim
//   to detect a rooted or jailbroken device, a debugger, or tampering.
// - Every signal here can be lied about by a compromised device. The
//   real protection is server-side (RLS / RBAC on every operation)
//   plus encryption at rest for data kept on the device; nothing in
//   this file is a security boundary.
// - The result is warn-only by design: it never blocks sign-in or any
//   feature. It exists so a teacher or admin notices "this is an
//   emulator / dev build" before trusting it with real school data.
//
// Collection (native reads) is kept separate from evaluation (pure),
// so the decision logic is unit-tested without a device.

import type ConstantsModule from "expo-constants";
import type * as DeviceModule from "expo-device";

// The native modules are required lazily inside collectIntegritySignals
// (never at import time) so this module stays importable where the
// native runtime is absent — bun unit tests, web SSR — and a missing
// native module degrades to "unknown" signals instead of a crash.
declare const require: (id: string) => unknown;

/** Where the JS bundle is running (expo-constants ExecutionEnvironment). */
export type ExecutionEnv = "storeClient" | "standalone" | "bare" | "unknown";

/** Coarse device class (expo-device DeviceType), for the report only. */
export type DeviceKind = "phone" | "tablet" | "desktop" | "tv" | "unknown";

export interface IntegritySignals {
  /** true on a physical device, false on an emulator/simulator. */
  isDevice: boolean;
  /** Development build / dev mode (__DEV__). */
  isDev: boolean;
  executionEnvironment: ExecutionEnv;
  deviceType: DeviceKind;
}

export type IntegrityReasonKey = "emulator" | "dev-build" | "store-client";

export interface IntegrityReason {
  /** Stable numbered code, e.g. for support reports. */
  code: "INT-01" | "INT-02" | "INT-03";
  key: IntegrityReasonKey;
}

export interface IntegrityReport {
  /** "ok" = nothing to surface; "warn" = show a notice, never block. */
  level: "ok" | "warn";
  reasons: IntegrityReason[];
  signals: IntegritySignals;
}

/** Normalize the raw expo-constants value; anything unrecognized is unknown. */
export function normalizeExecutionEnv(raw: unknown): ExecutionEnv {
  return raw === "storeClient" || raw === "standalone" || raw === "bare" ? raw : "unknown";
}

/** Normalize the raw expo-device DeviceType number (0..4, or null). */
export function normalizeDeviceKind(raw: number | null | undefined): DeviceKind {
  switch (raw) {
    case 1:
      return "phone";
    case 2:
      return "tablet";
    case 3:
      return "desktop";
    case 4:
      return "tv";
    default:
      return "unknown";
  }
}

/**
 * Pure evaluation of collected signals.
 *
 * Warns on: emulator/simulator, development build, and Expo Go / dev
 * client (storeClient). A physical device running a standalone or
 * bare production build is "ok". An unknown environment or device
 * type alone does not warn — unknown is not evidence of anything,
 * and false alarms would train users to ignore the real ones.
 */
export function evaluateIntegrity(signals: IntegritySignals): IntegrityReport {
  const reasons: IntegrityReason[] = [];
  if (!signals.isDevice) reasons.push({ code: "INT-01", key: "emulator" });
  if (signals.isDev) reasons.push({ code: "INT-02", key: "dev-build" });
  if (signals.executionEnvironment === "storeClient") {
    reasons.push({ code: "INT-03", key: "store-client" });
  }
  return { level: reasons.length > 0 ? "warn" : "ok", reasons, signals };
}

/** Read the native signals once. No I/O, no network, no identifiers. */
export function collectIntegritySignals(): IntegritySignals {
  let device: typeof DeviceModule | null = null;
  let constants: typeof ConstantsModule | null = null;
  try {
    device = require("expo-device") as typeof DeviceModule;
  } catch {
    device = null;
  }
  try {
    const mod = require("expo-constants") as { default?: typeof ConstantsModule };
    constants = mod.default ?? (mod as typeof ConstantsModule);
  } catch {
    constants = null;
  }
  return {
    // Absent native module (tests/web) is "unknown", not an emulator:
    // default to a physical device so nothing warns spuriously.
    isDevice: device?.isDevice ?? true,
    isDev: typeof __DEV__ !== "undefined" && __DEV__,
    executionEnvironment: normalizeExecutionEnv(constants?.executionEnvironment),
    deviceType: normalizeDeviceKind(device?.deviceType),
  };
}

/** Current report for this session; signals do not change at runtime. */
export function currentIntegrity(): IntegrityReport {
  return evaluateIntegrity(collectIntegritySignals());
}
