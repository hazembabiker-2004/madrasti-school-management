// Pure-evaluation tests for environment-integrity signals. The native
// modules are mocked so collection mapping is covered too; the
// decision logic itself takes plain signal objects.

import { describe, expect, mock, test } from "bun:test";

mock.module("expo-device", () => ({ isDevice: true, deviceType: 1 }));
mock.module("expo-constants", () => ({
  default: { executionEnvironment: "standalone" },
}));

const {
  collectIntegritySignals,
  currentIntegrity,
  evaluateIntegrity,
  normalizeDeviceKind,
  normalizeExecutionEnv,
} = await import("./integrity");
import type { IntegritySignals } from "./integrity";

const productionPhone: IntegritySignals = {
  isDevice: true,
  isDev: false,
  executionEnvironment: "standalone",
  deviceType: "phone",
};

describe("evaluateIntegrity", () => {
  test("physical device, standalone production build is ok", () => {
    const report = evaluateIntegrity(productionPhone);
    expect(report.level).toBe("ok");
    expect(report.reasons).toEqual([]);
    expect(report.signals).toEqual(productionPhone);
  });

  test("physical device, bare production build is ok", () => {
    const report = evaluateIntegrity({ ...productionPhone, executionEnvironment: "bare" });
    expect(report.level).toBe("ok");
    expect(report.reasons).toEqual([]);
  });

  test("emulator warns with INT-01 only", () => {
    const report = evaluateIntegrity({ ...productionPhone, isDevice: false });
    expect(report.level).toBe("warn");
    expect(report.reasons).toEqual([{ code: "INT-01", key: "emulator" }]);
  });

  test("development build warns with INT-02 only", () => {
    const report = evaluateIntegrity({ ...productionPhone, isDev: true });
    expect(report.level).toBe("warn");
    expect(report.reasons).toEqual([{ code: "INT-02", key: "dev-build" }]);
  });

  test("Expo Go / dev client (storeClient) warns with INT-03 only", () => {
    const report = evaluateIntegrity({ ...productionPhone, executionEnvironment: "storeClient" });
    expect(report.level).toBe("warn");
    expect(report.reasons).toEqual([{ code: "INT-03", key: "store-client" }]);
  });

  test("combined signals list every reason in stable numbered order", () => {
    const report = evaluateIntegrity({
      isDevice: false,
      isDev: true,
      executionEnvironment: "storeClient",
      deviceType: "unknown",
    });
    expect(report.level).toBe("warn");
    expect(report.reasons).toEqual([
      { code: "INT-01", key: "emulator" },
      { code: "INT-02", key: "dev-build" },
      { code: "INT-03", key: "store-client" },
    ]);
  });

  test("unknown environment or device type alone does not warn", () => {
    const report = evaluateIntegrity({
      ...productionPhone,
      executionEnvironment: "unknown",
      deviceType: "unknown",
    });
    expect(report.level).toBe("ok");
    expect(report.reasons).toEqual([]);
  });

  test("tablet, desktop and tv production devices are ok", () => {
    for (const deviceType of ["tablet", "desktop", "tv"] as const) {
      expect(evaluateIntegrity({ ...productionPhone, deviceType }).level).toBe("ok");
    }
  });
});

describe("signal normalization", () => {
  test("execution environment passes known values, else unknown", () => {
    expect(normalizeExecutionEnv("storeClient")).toBe("storeClient");
    expect(normalizeExecutionEnv("standalone")).toBe("standalone");
    expect(normalizeExecutionEnv("bare")).toBe("bare");
    expect(normalizeExecutionEnv(undefined)).toBe("unknown");
    expect(normalizeExecutionEnv("something-else")).toBe("unknown");
  });

  test("device type numbers map to kinds, else unknown", () => {
    expect(normalizeDeviceKind(1)).toBe("phone");
    expect(normalizeDeviceKind(2)).toBe("tablet");
    expect(normalizeDeviceKind(3)).toBe("desktop");
    expect(normalizeDeviceKind(4)).toBe("tv");
    expect(normalizeDeviceKind(0)).toBe("unknown");
    expect(normalizeDeviceKind(null)).toBe("unknown");
    expect(normalizeDeviceKind(undefined)).toBe("unknown");
  });
});

describe("collection (mocked native modules)", () => {
  test("collectIntegritySignals maps native values", () => {
    expect(collectIntegritySignals()).toEqual(productionPhone);
  });

  test("currentIntegrity is ok for the mocked production device", () => {
    expect(currentIntegrity().level).toBe("ok");
  });
});
