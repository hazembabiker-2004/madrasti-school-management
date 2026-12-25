import { describe, expect, test } from "bun:test";

import {
  base64ToBytes,
  bytesToBase64,
  createEncryptedStore,
  decryptValue,
  ENCRYPTED_VALUE_PREFIX,
  EncryptionKeyError,
  encryptValue,
  loadOrCreateEncryptionKey,
  OFFLINE_ENCRYPTION_KEY_NAME,
  type RandomBytes,
} from "./encrypted-store";
import type { KeyValueStore } from "./secure-storage";

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
    getAllKeys: async () => [...data.keys()],
  };
}

/** Deterministic stand-in for expo-crypto: distinct bytes per call. */
function counterRandom(): RandomBytes {
  let counter = 0;
  return async (byteCount) => {
    counter += 1;
    return Uint8Array.from({ length: byteCount }, (_, i) => (counter * 37 + i * 11) & 0xff);
  };
}

const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 0xff);
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 13 + 5) & 0xff);
const NONCE = Uint8Array.from({ length: 24 }, (_, i) => (i * 3 + 1) & 0xff);
const QUEUE_KEY = "madrasti.offline.queue.v1.user-1.org-1";
const QUEUE_JSON = JSON.stringify([{ id: "op-1", payload: { kind: "saveRegister" } }]);

function encrypted(inner: KeyValueStore, extra: { onAuthFailure?: (key: string) => void } = {}) {
  return createEncryptedStore(inner, {
    loadKey: async () => KEY,
    randomBytes: counterRandom(),
    ...extra,
  });
}

describe("base64 helpers", () => {
  test("round-trip every length", () => {
    for (let length = 1; length <= 64; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 31 + length) & 0xff);
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    }
  });

  test("reject malformed and non-canonical encodings", () => {
    expect(base64ToBytes("")).toBeNull();
    expect(base64ToBytes("abc")).toBeNull(); // not a multiple of 4
    expect(base64ToBytes("ab$= ")).toBeNull(); // invalid characters
    expect(base64ToBytes("a===")).toBeNull(); // excess padding
    expect(base64ToBytes("AB==")).toBeNull(); // non-zero padding bits
    expect(base64ToBytes("AQID")).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe("encryptValue / decryptValue", () => {
  test("round-trips Arabic JSON and the empty string", () => {
    const arabic = JSON.stringify({ name: "مدرسة النور — الصف الثالث", present: 28 });
    const stored = encryptValue(KEY, QUEUE_KEY, arabic, NONCE);
    expect(stored.startsWith(ENCRYPTED_VALUE_PREFIX)).toBe(true);
    expect(stored).not.toContain("مدرسة");
    expect(decryptValue(KEY, QUEUE_KEY, stored)).toBe(arabic);
    expect(decryptValue(KEY, QUEUE_KEY, encryptValue(KEY, QUEUE_KEY, "", NONCE))).toBe("");
  });

  test("a single tampered byte fails authentication", () => {
    const stored = encryptValue(KEY, QUEUE_KEY, QUEUE_JSON, NONCE);
    // Flip one base64 character inside the sealed blob (past the nonce).
    const at = ENCRYPTED_VALUE_PREFIX.length + 40;
    const flipped = stored[at] === "A" ? "B" : "A";
    const tampered = stored.slice(0, at) + flipped + stored.slice(at + 1);
    expect(decryptValue(KEY, QUEUE_KEY, tampered)).toBeNull();
    // Truncation and garbage after the prefix fail too.
    expect(decryptValue(KEY, QUEUE_KEY, stored.slice(0, -8))).toBeNull();
    expect(decryptValue(KEY, QUEUE_KEY, `${ENCRYPTED_VALUE_PREFIX}!!!`)).toBeNull();
    expect(decryptValue(KEY, QUEUE_KEY, QUEUE_JSON)).toBeNull(); // no prefix
  });

  test("a different AAD (storage key) or device key fails authentication", () => {
    const stored = encryptValue(KEY, QUEUE_KEY, QUEUE_JSON, NONCE);
    // Transplanted to another user/org scope key: bound by AAD, rejected.
    expect(decryptValue(KEY, "madrasti.offline.queue.v1.user-2.org-1", stored)).toBeNull();
    expect(decryptValue(KEY, `${QUEUE_KEY}.corrupt`, stored)).toBeNull();
    expect(decryptValue(OTHER_KEY, QUEUE_KEY, stored)).toBeNull();
  });

  test("wrong-sized key or nonce is a programmer error, not silent", () => {
    expect(() => encryptValue(new Uint8Array(16), QUEUE_KEY, "x", NONCE)).toThrow(
      EncryptionKeyError,
    );
    expect(() => encryptValue(KEY, QUEUE_KEY, "x", new Uint8Array(12))).toThrow(EncryptionKeyError);
    expect(() => decryptValue(new Uint8Array(16), QUEUE_KEY, "whatever")).toThrow(
      EncryptionKeyError,
    );
  });
});

describe("createEncryptedStore", () => {
  test("round-trips through the inner store; keys are unchanged", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const atRest = inner.data.get(QUEUE_KEY) as string;
    expect(atRest.startsWith(ENCRYPTED_VALUE_PREFIX)).toBe(true);
    expect(atRest).not.toContain("saveRegister");
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    expect(await store.getAllKeys?.()).toEqual([QUEUE_KEY]);
    expect(await store.getItem("absent")).toBeNull();
    await store.removeItem(QUEUE_KEY);
    expect(await store.getItem(QUEUE_KEY)).toBeNull();
    expect(inner.data.size).toBe(0);
  });

  test("the same plaintext encrypts differently every write (fresh nonce)", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const first = inner.data.get(QUEUE_KEY);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const second = inner.data.get(QUEUE_KEY);
    expect(first).not.toBe(second);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("legacy plaintext is read once and migrated to ciphertext in place", async () => {
    const inner = memoryStore();
    inner.data.set(QUEUE_KEY, QUEUE_JSON); // pre-encryption queue
    const store = encrypted(inner);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    const migrated = inner.data.get(QUEUE_KEY) as string;
    expect(migrated.startsWith(ENCRYPTED_VALUE_PREFIX)).toBe(true);
    expect(decryptValue(KEY, QUEUE_KEY, migrated)).toBe(QUEUE_JSON);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("legacy value still serves if migration cannot run; writes fail closed", async () => {
    const inner = memoryStore();
    inner.data.set(QUEUE_KEY, QUEUE_JSON);
    const store = createEncryptedStore(inner, {
      loadKey: async () => {
        throw new Error("key store unavailable");
      },
      randomBytes: counterRandom(),
    });
    // No queue loss on read, and the legacy bytes are left untouched.
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    expect(inner.data.get(QUEUE_KEY)).toBe(QUEUE_JSON);
    // But a new write never falls back to plaintext.
    await expect(store.setItem(QUEUE_KEY, "[]")).rejects.toThrow("key store unavailable");
    expect(inner.data.get(QUEUE_KEY)).toBe(QUEUE_JSON);
    // Clearing/enumeration need no key (sign-out wipe still works).
    expect(await store.getAllKeys?.()).toEqual([QUEUE_KEY]);
    await store.removeItem(QUEUE_KEY);
    expect(inner.data.size).toBe(0);
  });

  test("tampered ciphertext is returned verbatim for quarantine, never null/deleted", async () => {
    const inner = memoryStore();
    const failures: string[] = [];
    const store = encrypted(inner, { onAuthFailure: (key) => failures.push(key) });
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    const at = ENCRYPTED_VALUE_PREFIX.length + 40;
    const tampered = sealed.slice(0, at) + (sealed[at] === "A" ? "B" : "A") + sealed.slice(at + 1);
    inner.data.set(QUEUE_KEY, tampered);
    // The offline layer's JSON.parse fails on this and quarantines the
    // exact bytes as visible corruption; the queue is not swallowed.
    expect(await store.getItem(QUEUE_KEY)).toBe(tampered);
    expect(inner.data.get(QUEUE_KEY)).toBe(tampered);
    expect(failures).toEqual([QUEUE_KEY]);
  });

  test("ciphertext transplanted to another scope key is verbatim corruption there", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    const otherScope = "madrasti.offline.queue.v1.user-2.org-1";
    inner.data.set(otherScope, sealed);
    expect(await store.getItem(otherScope)).toBe(sealed);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("key load is single-flighted and retried after a transient failure", async () => {
    const inner = memoryStore();
    let loads = 0;
    let failFirst = true;
    const store = createEncryptedStore(inner, {
      loadKey: async () => {
        loads += 1;
        if (failFirst) {
          failFirst = false;
          throw new Error("transient");
        }
        return KEY;
      },
      randomBytes: counterRandom(),
    });
    await expect(store.setItem(QUEUE_KEY, QUEUE_JSON)).rejects.toThrow("transient");
    await Promise.all([
      store.setItem(QUEUE_KEY, QUEUE_JSON),
      store.setItem("other", QUEUE_JSON),
      store.getItem(QUEUE_KEY),
    ]);
    expect(loads).toBe(2); // one failed attempt + one shared success
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });
});

describe("loadOrCreateEncryptionKey", () => {
  test("creates a 32-byte key once, persists it base64, then reuses it", async () => {
    const keyStore = memoryStore();
    let generated = 0;
    const random: RandomBytes = async (byteCount) => {
      generated += 1;
      return counterRandom()(byteCount);
    };
    const first = await loadOrCreateEncryptionKey(keyStore, random);
    expect(first.length).toBe(32);
    const persisted = keyStore.data.get(OFFLINE_ENCRYPTION_KEY_NAME) as string;
    expect(base64ToBytes(persisted)).toEqual(first);
    const second = await loadOrCreateEncryptionKey(keyStore, random);
    expect(second).toEqual(first);
    expect(generated).toBe(1);
  });

  test("malformed stored key throws instead of regenerating over data", async () => {
    for (const bad of ["not-base64!!", bytesToBase64(new Uint8Array(16)), ""]) {
      const keyStore = memoryStore();
      keyStore.data.set(OFFLINE_ENCRYPTION_KEY_NAME, bad);
      await expect(loadOrCreateEncryptionKey(keyStore, counterRandom())).rejects.toThrow(
        EncryptionKeyError,
      );
      expect(keyStore.data.get(OFFLINE_ENCRYPTION_KEY_NAME)).toBe(bad);
    }
  });

  test("key-store read error propagates; no key is generated or written", async () => {
    let writes = 0;
    const keyStore: KeyValueStore = {
      getItem: async () => {
        throw new Error("keychain locked");
      },
      setItem: async () => {
        writes += 1;
      },
      removeItem: async () => undefined,
    };
    await expect(loadOrCreateEncryptionKey(keyStore, counterRandom())).rejects.toThrow(
      "keychain locked",
    );
    expect(writes).toBe(0);
  });
});
