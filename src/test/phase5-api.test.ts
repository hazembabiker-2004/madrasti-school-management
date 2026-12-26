import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cleanupOrphanLogos,
  countOrThrow,
  LOGO_SIGNED_URL_SECONDS,
  removeLogo,
  signedLogoUrl,
  uploadLogo,
} from "@/lib/phase5-api";

type StorageError = { message: string } | null;
type Entry = { name: string; created_at: string | null };

const mock = vi.hoisted(() => {
  const state = {
    signedCalls: [] as [string, number][],
    listCalls: [] as string[],
    removeCalls: [] as string[][],
    uploadCalls: [] as string[],
    updates: [] as { table: string; values: unknown }[],
    signedResult: {
      data: { signedUrl: "https://example.invalid/signed" } as { signedUrl: string } | null,
      error: null as StorageError,
    },
    listResult: { data: [] as Entry[] | null, error: null as StorageError },
    removeError: null as StorageError,
    uploadError: null as StorageError,
    rowResult: {
      data: [{ logo_path: "set" }] as { logo_path: string | null }[] | null,
      error: null as StorageError,
    },
    currentLogo: {
      data: null as { logo_path: string | null } | null,
      error: null as StorageError,
    },
  };
  const bucket = {
    createSignedUrl: async (path: string, seconds: number) => {
      state.signedCalls.push([path, seconds]);
      return state.signedResult;
    },
    list: async (folder: string) => {
      state.listCalls.push(folder);
      return state.listResult;
    },
    remove: async (paths: string[]) => {
      state.removeCalls.push([...paths]);
      return { data: null, error: state.removeError };
    },
    upload: async (path: string) => {
      state.uploadCalls.push(path);
      return { data: { path }, error: state.uploadError };
    },
  };
  const reset = () => {
    state.signedCalls = [];
    state.listCalls = [];
    state.removeCalls = [];
    state.uploadCalls = [];
    state.updates = [];
    state.signedResult = {
      data: { signedUrl: "https://example.invalid/signed" },
      error: null,
    };
    state.listResult = { data: [], error: null };
    state.removeError = null;
    state.uploadError = null;
    state.rowResult = { data: [{ logo_path: "set" }], error: null };
    state.currentLogo = { data: null, error: null };
  };
  return { state, bucket, reset };
});

// uploadLogo re-encodes at the write boundary (pentest3 #11); the
// fixture PNG head is not a decodable image, so the canvas round-trip
// is mocked to identity here and covered for real in pentest3-keys.
vi.mock("@/lib/org-api", () => ({
  reencodeLogoFile: async (file: File) => file,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: () => mock.bucket },
    from: (table: string) => ({
      update: (values: unknown) => {
        mock.state.updates.push({ table, values });
        return {
          eq: () => ({
            select: async () => mock.state.rowResult,
          }),
        };
      },
      select: () => ({
        eq: () => ({
          maybeSingle: async () => mock.state.currentLogo,
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

const ORG = "123e4567-e89b-42d3-a456-426614174000";
const OTHER_ORG = "123e4567-e89b-42d3-a456-426614174001";
// Minimal PNG header with a real IHDR declaring 512x512.
const PNG_HEAD = (() => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(bytes.buffer).setUint32(16, 512);
  new DataView(bytes.buffer).setUint32(20, 512);
  return bytes;
})();

function logoFile(type: string, head: Uint8Array, size = head.length): File {
  // A real File: slice/arrayBuffer behave as in the browser. Only the
  // declared size is overridden, for the oversize/empty cases.
  const file = new File([head.slice()], "logo", { type });
  if (size !== head.length) Object.defineProperty(file, "size", { value: size });
  return file;
}

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

beforeEach(() => {
  mock.reset();
});

describe("signedLogoUrl", () => {
  it("signs only the organization's own logo path, for 900 seconds", async () => {
    await expect(signedLogoUrl(ORG, `${ORG}/logo-123.png`)).resolves.toBe(
      "https://example.invalid/signed",
    );
    expect(LOGO_SIGNED_URL_SECONDS).toBe(900);
    expect(mock.state.signedCalls).toEqual([[`${ORG}/logo-123.png`, 900]]);
  });

  it("returns null for a foreign or malformed path without calling storage", async () => {
    await expect(signedLogoUrl(ORG, `${OTHER_ORG}/logo-123.png`)).resolves.toBeNull();
    await expect(signedLogoUrl(ORG, `${ORG}/logo-123.svg`)).resolves.toBeNull();
    await expect(signedLogoUrl(ORG, "https://example.invalid/logo.png")).resolves.toBeNull();
    expect(mock.state.signedCalls).toEqual([]);
  });
});

describe("uploadLogo validation", () => {
  it("rejects a file whose signature does not match its declared type", async () => {
    const html = new TextEncoder().encode("<svg onload=alert(1)>");
    await expect(uploadLogo(ORG, logoFile("image/png", html), null)).rejects.toThrow(
      "LOGO_TYPE_INVALID",
    );
    await expect(uploadLogo(ORG, logoFile("image/svg+xml", html), null)).rejects.toThrow(
      "LOGO_TYPE_INVALID",
    );
    expect(mock.state.uploadCalls).toEqual([]);
  });

  it("rejects a pixel-bomb logo before storage", async () => {
    const bomb = PNG_HEAD.slice();
    new DataView(bomb.buffer).setUint32(16, 100_000);
    new DataView(bomb.buffer).setUint32(20, 100_000);
    await expect(uploadLogo(ORG, logoFile("image/png", bomb), null)).rejects.toThrow(
      "LOGO_DIMENSIONS_INVALID",
    );
    expect(mock.state.uploadCalls).toEqual([]);
  });

  it("rejects an oversized or empty logo with the size code", async () => {
    await expect(
      uploadLogo(ORG, logoFile("image/png", PNG_HEAD, 3 * 1024 * 1024), null),
    ).rejects.toThrow("LOGO_SIZE_INVALID");
    await expect(uploadLogo(ORG, logoFile("image/png", PNG_HEAD, 0), null)).rejects.toThrow(
      "LOGO_SIZE_INVALID",
    );
    expect(mock.state.uploadCalls).toEqual([]);
  });
});

describe("uploadLogo cleanup", () => {
  it("removes the uploaded file when the row update is refused", async () => {
    mock.state.rowResult = { data: null, error: { message: "FORBIDDEN" } };
    await expect(uploadLogo(ORG, logoFile("image/png", PNG_HEAD), null)).rejects.toThrow(
      "FORBIDDEN",
    );
    expect(mock.state.uploadCalls).toHaveLength(1);
    expect(mock.state.removeCalls).toEqual([mock.state.uploadCalls]);
    expect(mock.state.listCalls).toEqual([]);
  });

  it("never deletes a foreign previousPath", async () => {
    const result = await uploadLogo(
      ORG,
      logoFile("image/png", PNG_HEAD),
      `${OTHER_ORG}/logo-1.png`,
    );
    expect(result.path).toMatch(new RegExp(`^${ORG}/logo-[0-9]+\\.png$`));
    expect(result.cleanupFailed).toEqual([]);
    expect(result.cleanupPending).toBe(false);
    expect(mock.state.removeCalls).toEqual([]);
    expect(mock.state.listCalls).toEqual([ORG]);
  });

  it("reports a failed previous-file removal once, even when the sweep retries it", async () => {
    const previous = `${ORG}/logo-1.png`;
    mock.state.removeError = { message: "storage unavailable" };
    mock.state.listResult = {
      data: [{ name: "logo-1.png", created_at: hoursAgo(2) }],
      error: null,
    };
    const result = await uploadLogo(ORG, logoFile("image/png", PNG_HEAD), previous);
    expect(result.cleanupFailed).toEqual([previous]);
    expect(result.cleanupPending).toBe(true);
    expect(mock.state.removeCalls).toEqual([[previous], [previous]]);
  });

  it("reports pending with no phantom paths when the sweep listing fails", async () => {
    mock.state.listResult = { data: null, error: { message: "list failed" } };
    const result = await uploadLogo(ORG, logoFile("image/png", PNG_HEAD), null);
    expect(result.cleanupFailed).toEqual([]);
    expect(result.cleanupPending).toBe(true);
    expect(mock.state.removeCalls).toEqual([]);
  });
});

describe("cleanupOrphanLogos", () => {
  it("returns a structured pending result when listing fails", async () => {
    mock.state.listResult = { data: null, error: { message: "list failed" } };
    await expect(cleanupOrphanLogos(ORG, `${ORG}/logo-9.png`)).resolves.toEqual({
      pending: true,
      failed: [],
      skipped: [],
      candidates: [],
    });
    expect(mock.state.removeCalls).toEqual([]);
  });

  it("sweeps old orphans, keeps the referenced and recent ones, and reports failures", async () => {
    mock.state.listResult = {
      data: [
        { name: "logo-1.png", created_at: hoursAgo(2) },
        { name: "logo-2.png", created_at: hoursAgo(2) },
        { name: "logo-3.png", created_at: hoursAgo(0.5) },
        { name: "logo-4.svg", created_at: hoursAgo(2) },
      ],
      error: null,
    };
    await expect(cleanupOrphanLogos(ORG, `${ORG}/logo-2.png`)).resolves.toEqual({
      pending: false,
      failed: [],
      skipped: [],
      candidates: [`${ORG}/logo-1.png`],
    });
    expect(mock.state.removeCalls).toEqual([[`${ORG}/logo-1.png`]]);

    mock.reset();
    mock.state.listResult = {
      data: [{ name: "logo-1.png", created_at: hoursAgo(2) }],
      error: null,
    };
    mock.state.removeError = { message: "storage unavailable" };
    await expect(cleanupOrphanLogos(ORG, null)).resolves.toEqual({
      pending: true,
      failed: [`${ORG}/logo-1.png`],
      skipped: [],
      candidates: [`${ORG}/logo-1.png`],
    });
  });

  it("keeps the logo_path re-read from the database, not only the caller's word", async () => {
    // Another admin replaced the logo after this caller read it: the sweep
    // must keep the database's current path even though keepPath is stale.
    mock.state.currentLogo = { data: { logo_path: `${ORG}/logo-7.png` }, error: null };
    mock.state.listResult = {
      data: [
        { name: "logo-1.png", created_at: hoursAgo(2) },
        { name: "logo-7.png", created_at: hoursAgo(2) },
      ],
      error: null,
    };
    const result = await cleanupOrphanLogos(ORG, `${ORG}/logo-2.png`);
    expect(result.candidates).toEqual([`${ORG}/logo-1.png`]);
    expect(mock.state.removeCalls).toEqual([[`${ORG}/logo-1.png`]]);
  });

  it("deletes nothing when the referenced path cannot be re-read", async () => {
    mock.state.currentLogo = { data: null, error: { message: "read failed" } };
    mock.state.listResult = {
      data: [{ name: "logo-1.png", created_at: hoursAgo(2) }],
      error: null,
    };
    await expect(cleanupOrphanLogos(ORG, null)).resolves.toEqual({
      pending: true,
      failed: [],
      skipped: [],
      candidates: [],
    });
    expect(mock.state.removeCalls).toEqual([]);
    expect(mock.state.listCalls).toEqual([]);
  });

  it("reports invalid created_at objects as skipped and dry-runs without deleting", async () => {
    mock.state.listResult = {
      data: [
        { name: "logo-1.png", created_at: hoursAgo(2) },
        { name: "logo-2.png", created_at: null },
        { name: "logo-3.png", created_at: "not-a-date" },
      ],
      error: null,
    };
    await expect(cleanupOrphanLogos(ORG, null, { dryRun: true })).resolves.toEqual({
      pending: false,
      failed: [],
      skipped: [`${ORG}/logo-2.png`, `${ORG}/logo-3.png`],
      candidates: [`${ORG}/logo-1.png`],
    });
    expect(mock.state.removeCalls).toEqual([]);
  });
});

describe("removeLogo", () => {
  it("deletes the logo, sweeps old orphans, and keeps recent objects", async () => {
    mock.state.listResult = {
      data: [
        { name: "logo-1.png", created_at: hoursAgo(3) },
        { name: "logo-2.png", created_at: hoursAgo(0.5) },
      ],
      error: null,
    };
    const result = await removeLogo(ORG, `${ORG}/logo-9.png`);
    expect(result).toEqual({ path: null, cleanupFailed: [], cleanupPending: false });
    expect(mock.state.removeCalls).toEqual([[`${ORG}/logo-9.png`], [`${ORG}/logo-1.png`]]);
  });

  it("never deletes a foreign path directly, but still sweeps its own folder", async () => {
    const result = await removeLogo(ORG, `${OTHER_ORG}/logo-9.png`);
    expect(result).toEqual({ path: null, cleanupFailed: [], cleanupPending: false });
    expect(mock.state.removeCalls).toEqual([]);
    expect(mock.state.listCalls).toEqual([ORG]);
  });

  it("reports pending when the sweep listing fails after removal", async () => {
    mock.state.listResult = { data: null, error: { message: "list failed" } };
    const result = await removeLogo(ORG, `${ORG}/logo-9.png`);
    expect(result).toEqual({ path: null, cleanupFailed: [], cleanupPending: true });
  });
});

describe("countOrThrow (FE-G2-04)", () => {
  it("returns the count, and 0 only for a successful empty count", () => {
    expect(countOrThrow({ count: 7, error: null })).toBe(7);
    expect(countOrThrow({ count: null, error: null })).toBe(0);
  });

  it("rethrows a failed count instead of swallowing it as 0 used", () => {
    const failure = new Error("count failed");
    expect(() => countOrThrow({ count: null, error: failure })).toThrow(failure);
    expect(() => countOrThrow({ count: 0, error: failure })).toThrow(failure);
  });
});
