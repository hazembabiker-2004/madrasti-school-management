import { describe, expect, test } from "bun:test";

import {
  base64ToBytes,
  bytesToBase64,
  corruptMarker,
  createEncryptedStore,
  decryptValue,
  ENCRYPTED_VALUE_PREFIX,
  ENCRYPTED_VALUE_PREFIX_V2,
  EncryptionKeyError,
  encryptValue,
  highWaterNameFor,
  isOfflineDataKey,
  keyringNameFor,
  loadOrCreateEncryptionKey,
  migrationMarkerNameFor,
  OFFLINE_ENCRYPTION_KEY_NAME,
  rotateUserKeyring,
  scopeUserSegment,
  sha256Hex,
  type RandomBytes,
} from "./encrypted-store";
import { createOfflineQueue } from "./offline-queue";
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

function encrypted(
  inner: KeyValueStore,
  extra: {
    onAuthFailure?: (key: string) => void;
    keyStore?: KeyValueStore & { data: Map<string, string> };
    now?: () => number;
    rotationAgeMs?: number;
  } = {},
) {
  const { keyStore = memoryStore(), ...rest } = extra;
  return createEncryptedStore(inner, {
    keyStore,
    randomBytes: counterRandom(),
    ...rest,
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
    expect(atRest.startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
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
    expect(migrated.startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
    expect(migrated).not.toContain("saveRegister");
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("legacy plaintext is not served while migration cannot run; writes fail closed", async () => {
    const inner = memoryStore();
    inner.data.set(QUEUE_KEY, QUEUE_JSON);
    const brokenKeyStore: KeyValueStore = {
      getItem: async () => {
        throw new Error("key store unavailable");
      },
      setItem: async () => {
        throw new Error("key store unavailable");
      },
      removeItem: async () => undefined,
    };
    const store = createEncryptedStore(inner, {
      keyStore: brokenKeyStore,
      randomBytes: counterRandom(),
    });
    // Without the marker/keyring the value cannot be proven to be
    // pre-migration legacy, so it is not served — but its bytes stay
    // exactly where they were for the next attempt (no queue loss).
    await expect(store.getItem(QUEUE_KEY)).rejects.toThrow("key store unavailable");
    expect(inner.data.get(QUEUE_KEY)).toBe(QUEUE_JSON);
    // A new write never falls back to plaintext either.
    await expect(store.setItem(QUEUE_KEY, "[]")).rejects.toThrow("key store unavailable");
    expect(inner.data.get(QUEUE_KEY)).toBe(QUEUE_JSON);
    // Clearing/enumeration still work (sign-out wipe).
    expect(await store.getAllKeys?.()).toEqual([QUEUE_KEY]);
    await store.removeItem(QUEUE_KEY);
    expect(inner.data.size).toBe(0);
  });

  test("tampered ciphertext returns a corrupt marker for quarantine, never the bytes", async () => {
    const inner = memoryStore();
    const failures: string[] = [];
    const store = encrypted(inner, { onAuthFailure: (key) => failures.push(key) });
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    const at = sealed.indexOf(":") + 41;
    const tampered = sealed.slice(0, at) + (sealed[at] === "A" ? "B" : "A") + sealed.slice(at + 1);
    inner.data.set(QUEUE_KEY, tampered);
    // The marker is not JSON, so the offline layer quarantines it
    // visibly; the exact bytes stay untouched in the inner store.
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(tampered));
    expect(inner.data.get(QUEUE_KEY)).toBe(tampered);
    expect(failures).toEqual([QUEUE_KEY]);
  });

  test("ciphertext transplanted to another scope key is a corrupt marker there", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    const otherScope = "madrasti.offline.queue.v1.user-2.org-1";
    inner.data.set(otherScope, sealed);
    expect(await store.getItem(otherScope)).toBe(corruptMarker(sealed));
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("keyring load is single-flighted and retried after a transient failure", async () => {
    const inner = memoryStore();
    const backing = memoryStore();
    let failuresLeft = 1;
    let keyringReads = 0;
    const keyStore: KeyValueStore = {
      getItem: async (key) => {
        if (key === keyringNameFor("user-1")) keyringReads += 1;
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("transient");
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };
    const store = createEncryptedStore(inner, { keyStore, randomBytes: counterRandom() });
    await expect(store.setItem(QUEUE_KEY, QUEUE_JSON)).rejects.toThrow("transient");
    await Promise.all([
      store.setItem(QUEUE_KEY, QUEUE_JSON),
      store.setItem("madrasti.offline.v1.queue.user-1.org-2", QUEUE_JSON),
      store.getItem(QUEUE_KEY),
    ]);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    // One keyring was generated for the user and reused from cache.
    expect(backing.data.has(keyringNameFor("user-1"))).toBe(true);
    expect(keyringReads).toBeLessThanOrEqual(3);
  });

  test("pentest3-7: wipe-all key deletion + resetKey, same-process write survives restart", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const random = counterRandom();
    const deps = { keyStore, randomBytes: random };
    const store = createEncryptedStore(inner, deps);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const firstKeyring = keyStore.data.get(keyringNameFor("user-1"));
    expect(firstKeyring).toBeDefined();
    expect(keyStore.data.has(migrationMarkerNameFor("user-1"))).toBe(true);

    // Wipe-all: data gone, stored keyring + marker + legacy key
    // deleted, memoized key material reset. The marker must go with
    // the keyring, or fresh keyring generation would be refused.
    inner.data.clear();
    await keyStore.removeItem(keyringNameFor("user-1"));
    await keyStore.removeItem(migrationMarkerNameFor("user-1"));
    await keyStore.removeItem(OFFLINE_ENCRYPTION_KEY_NAME);
    store.resetKey();

    // First write after the wipe, same process: must seal under a
    // fresh keyring that is persisted, not the deleted in-memory one.
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const secondKeyring = keyStore.data.get(keyringNameFor("user-1"));
    expect(secondKeyring).toBeDefined();
    expect(secondKeyring).not.toBe(firstKeyring);
    expect(keyStore.data.has(migrationMarkerNameFor("user-1"))).toBe(true);

    // "Restart": a brand-new store over the same backends reads it back.
    const restarted = createEncryptedStore(inner, deps);
    expect(await restarted.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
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

describe("wave324: one-time migration, freshness, per-user keys", () => {
  test("sha256Hex matches FIPS 180-4 vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("مدرستي")).toHaveLength(64);
  });

  test("scopeUserSegment parses both offline layouts and rejects others", () => {
    expect(scopeUserSegment("madrasti.offline.v1.queue.user-9.org-1")).toBe("user-9");
    expect(scopeUserSegment("madrasti.offline.v1.cache.user-9.__orgs")).toBe("user-9");
    expect(scopeUserSegment(QUEUE_KEY)).toBe("user-1");
    expect(scopeUserSegment("madrasti.locale")).toBeNull();
    expect(scopeUserSegment("other")).toBeNull();
    // Only cache/queue data layouts are migratable; the shared
    // madrasti.offline.* prefix also covers this module's own
    // bookkeeping entries, which must never be scanned as data.
    expect(isOfflineDataKey("madrasti.offline.v1.queue.user-9.org-1")).toBe(true);
    expect(isOfflineDataKey("madrasti.offline.v1.cache.user-9.__orgs")).toBe(true);
    expect(isOfflineDataKey(QUEUE_KEY)).toBe(true);
    expect(isOfflineDataKey(keyringNameFor("user-9"))).toBe(false);
    expect(isOfflineDataKey(migrationMarkerNameFor("user-9"))).toBe(false);
    expect(isOfflineDataKey(highWaterNameFor(QUEUE_KEY))).toBe(false);
    expect(isOfflineDataKey(OFFLINE_ENCRYPTION_KEY_NAME)).toBe(false);
    expect(isOfflineDataKey("madrasti.offline.v1.queue.")).toBe(false);
    expect(isOfflineDataKey("madrasti.entrance.seen")).toBe(false);
    expect(isOfflineDataKey("sb-exampleproject-auth-token")).toBe(false);
  });

  test("plaintext after the migration marker is a corrupt marker, never served or deleted", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const failures: string[] = [];
    const store = encrypted(inner, { keyStore, onAuthFailure: (key) => failures.push(key) });
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    expect(keyStore.data.has(migrationMarkerNameFor("user-1"))).toBe(true);
    // Attacker/restored backup replaces the ciphertext with forged JSON.
    const forged = JSON.stringify([{ id: "op-forged", payload: { kind: "closeRegister" } }]);
    inner.data.set(QUEUE_KEY, forged);
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(forged));
    expect(inner.data.get(QUEUE_KEY)).toBe(forged);
    expect(failures).toEqual([QUEUE_KEY]);
  });

  test("migration is device-wide and per-user: every legacy value migrates once", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const user2Key = "madrasti.offline.v1.queue.user-2.org-1";
    inner.data.set(QUEUE_KEY, QUEUE_JSON);
    inner.data.set(user2Key, QUEUE_JSON);
    const store = encrypted(inner, { keyStore });
    // First access is user-1's; user-2's plaintext migrates in the same
    // scan so its window does not stay open until user-2 signs in.
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    expect((inner.data.get(user2Key) as string).startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
    expect(keyStore.data.has(migrationMarkerNameFor("user-1"))).toBe(true);
    expect(keyStore.data.has(migrationMarkerNameFor("user-2"))).toBe(true);
    // Distinct per-user keyrings under opaque names (no user id leaks).
    expect(keyringNameFor("user-1")).not.toBe(keyringNameFor("user-2"));
    expect(keyringNameFor("user-1")).not.toContain("user-1");
    expect(highWaterNameFor(QUEUE_KEY)).not.toContain("user-1");
    expect(keyStore.data.get(keyringNameFor("user-1"))).not.toBe(
      keyStore.data.get(keyringNameFor("user-2")),
    );
    expect(await store.getItem(user2Key)).toBe(QUEUE_JSON);
  });

  test("migration never touches foreign keys sharing AsyncStorage", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    // Everything else that lives in the same AsyncStorage: the web
    // Supabase session (+ PKCE verifier), primer/motion/locale/org
    // keys, and bookkeeping-shaped madrasti.offline.* entries.
    const foreign = new Map<string, string>([
      ["sb-exampleproject-auth-token", JSON.stringify({ access_token: "fake", user: { id: "u" } })],
      ["sb-exampleproject-auth-token-code-verifier", "fake-verifier"],
      ["lov.notifications.primer", "1"],
      ["madrasti.entrance.seen", JSON.stringify(["home", "register"])],
      ["madrasti.locale", "ar"],
      ["madrasti.org", "org-1"],
      ["madrasti.offline.kr.v2.0123456789abcdef0123456789abcdef", "not-a-keyring"],
      ["madrasti.offline.migrated.v2.0123456789abcdef0123456789abcdef", "1700000000000"],
      ["madrasti.offline.hw.v2.0123456789abcdef0123456789abcdef", "7"],
      [OFFLINE_ENCRYPTION_KEY_NAME, bytesToBase64(KEY)],
    ]);
    for (const [key, value] of foreign) inner.data.set(key, value);
    inner.data.set(QUEUE_KEY, QUEUE_JSON); // legacy plaintext to migrate
    const store = encrypted(inner, { keyStore });
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    expect((inner.data.get(QUEUE_KEY) as string).startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
    for (const [key, value] of foreign) expect(inner.data.get(key)).toBe(value);
    // No catch-all "device" group was migrated or marked.
    expect(keyStore.data.has(keyringNameFor("device"))).toBe(false);
    expect(keyStore.data.has(migrationMarkerNameFor("device"))).toBe(false);
    // A later scan (new process, another user's legacy value) still
    // leaves every foreign byte exactly as it was.
    const user2Key = "madrasti.offline.v1.queue.user-2.org-1";
    inner.data.set(user2Key, QUEUE_JSON);
    const fresh = encrypted(inner, { keyStore });
    expect(await fresh.getItem(user2Key)).toBe(QUEUE_JSON);
    expect((inner.data.get(user2Key) as string).startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
    for (const [key, value] of foreign) expect(inner.data.get(key)).toBe(value);
    expect(keyStore.data.has(migrationMarkerNameFor("device"))).toBe(false);
  });

  test("web shared storage: a rescan never encrypts the keyring/marker/high-water entries", async () => {
    // On web the key store IS AsyncStorage, so keyrings, markers and
    // high-water marks sit next to the ciphertexts and the Supabase
    // session. The next process's migration scan must skip them all.
    const shared = memoryStore();
    shared.data.set("sb-exampleproject-auth-token", JSON.stringify({ access_token: "fake" }));
    shared.data.set("lov.notifications.primer", "1");
    shared.data.set(OFFLINE_ENCRYPTION_KEY_NAME, bytesToBase64(KEY));
    shared.data.set(QUEUE_KEY, QUEUE_JSON);
    const first = encrypted(shared, { keyStore: shared });
    expect(await first.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    const bookkeeping = new Map(
      [...shared.data.entries()].filter(
        ([key]) =>
          key.startsWith("madrasti.offline.kr.") ||
          key.startsWith("madrasti.offline.migrated.") ||
          key.startsWith("madrasti.offline.hw."),
      ),
    );
    expect(bookkeeping.size).toBe(3); // keyring + marker + high-water
    // New process: another user's legacy plaintext triggers a rescan
    // over the whole shared storage.
    const user2Key = "madrasti.offline.v1.queue.user-2.org-1";
    shared.data.set(user2Key, QUEUE_JSON);
    const second = encrypted(shared, { keyStore: shared });
    expect(await second.getItem(user2Key)).toBe(QUEUE_JSON);
    for (const [key, value] of bookkeeping) expect(shared.data.get(key)).toBe(value);
    expect(shared.data.get("sb-exampleproject-auth-token")).toBe(
      JSON.stringify({ access_token: "fake" }),
    );
    expect(shared.data.get("lov.notifications.primer")).toBe("1");
    // The legacy v1 key is retired once migration completes
    // (wave335 Expo-4); bookkeeping entries above are untouched.
    expect(shared.data.has(OFFLINE_ENCRYPTION_KEY_NAME)).toBe(false);
    expect(shared.data.has(keyringNameFor("device"))).toBe(false);
    expect(shared.data.has(migrationMarkerNameFor("device"))).toBe(false);
    // And user-1's data still decrypts under its untouched keyring.
    expect(await second.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("migration race: a concurrent newer write is never overwritten by the legacy copy", async () => {
    const inner = memoryStore();
    inner.data.set(QUEUE_KEY, QUEUE_JSON);
    const store = encrypted(inner);
    const newer = JSON.stringify([{ id: "op-2", payload: { kind: "closeRegister" } }]);
    const [read] = await Promise.all([store.getItem(QUEUE_KEY), store.setItem(QUEUE_KEY, newer)]);
    expect([QUEUE_JSON, newer]).toContain(read);
    expect(await store.getItem(QUEUE_KEY)).toBe(newer);
  });

  test("v1 ciphertext migrates to the per-user keyring; legacy key is retired", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    keyStore.data.set(OFFLINE_ENCRYPTION_KEY_NAME, bytesToBase64(KEY));
    inner.data.set(QUEUE_KEY, encryptValue(KEY, QUEUE_KEY, QUEUE_JSON, NONCE));
    const store = encrypted(inner, { keyStore });
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    expect((inner.data.get(QUEUE_KEY) as string).startsWith(ENCRYPTED_VALUE_PREFIX_V2)).toBe(true);
    // Retired after the completed migration scan (wave335 Expo-4).
    expect(keyStore.data.has(OFFLINE_ENCRYPTION_KEY_NAME)).toBe(false);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("missing legacy key over v1 data: corrupt marker, no key generated over it", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const sealed = encryptValue(KEY, QUEUE_KEY, QUEUE_JSON, NONCE);
    inner.data.set(QUEUE_KEY, sealed);
    const failures: string[] = [];
    const store = encrypted(inner, { keyStore, onAuthFailure: (key) => failures.push(key) });
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(sealed));
    expect(inner.data.get(QUEUE_KEY)).toBe(sealed);
    expect(keyStore.data.has(OFFLINE_ENCRYPTION_KEY_NAME)).toBe(false);
    expect(failures).toEqual([QUEUE_KEY]);
    // The marker still set: plaintext is rejected from now on.
    inner.data.set(QUEUE_KEY, QUEUE_JSON);
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(QUEUE_JSON));
    expect(failures).toEqual([QUEUE_KEY, QUEUE_KEY]);
  });

  test("missing keyring over v2 data: corrupt-marker reads, refused writes, no regeneration", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const first = encrypted(inner, { keyStore });
    await first.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    // Android Keystore key lost / SecureStore wiped, ciphertexts remain.
    keyStore.data.delete(keyringNameFor("user-1"));
    const failures: string[] = [];
    const second = encrypted(inner, { keyStore, onAuthFailure: (key) => failures.push(key) });
    expect(await second.getItem(QUEUE_KEY)).toBe(corruptMarker(sealed));
    await expect(second.setItem(QUEUE_KEY, "[]")).rejects.toThrow(EncryptionKeyError);
    expect(inner.data.get(QUEUE_KEY)).toBe(sealed);
    expect(keyStore.data.has(keyringNameFor("user-1"))).toBe(false);
    expect(failures).toEqual([QUEUE_KEY]);
  });

  test("replaying an older copy is rollback corruption; the newest value still reads", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const oldCopy = inner.data.get(QUEUE_KEY) as string;
    const newer = JSON.stringify([]);
    await store.setItem(QUEUE_KEY, newer);
    const newCopy = inner.data.get(QUEUE_KEY) as string;
    inner.data.set(QUEUE_KEY, oldCopy);
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(oldCopy));
    inner.data.set(QUEUE_KEY, newCopy);
    expect(await store.getItem(QUEUE_KEY)).toBe(newer);
  });

  test("a deleted value cannot be resurrected by replaying its last copy", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const lastCopy = inner.data.get(QUEUE_KEY) as string;
    await store.removeItem(QUEUE_KEY);
    inner.data.set(QUEUE_KEY, lastCopy);
    expect(await store.getItem(QUEUE_KEY)).toBe(corruptMarker(lastCopy));
    // A fresh write after deletion works and reads back.
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    expect(await store.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
  });

  test("malformed freshness mark fails closed instead of serving or overwriting", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const store = encrypted(inner, { keyStore });
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    const sealed = inner.data.get(QUEUE_KEY) as string;
    keyStore.data.set(highWaterNameFor(QUEUE_KEY), "not-a-number");
    const fresh = encrypted(inner, { keyStore });
    await expect(fresh.getItem(QUEUE_KEY)).rejects.toThrow(EncryptionKeyError);
    await expect(fresh.setItem(QUEUE_KEY, "[]")).rejects.toThrow(EncryptionKeyError);
    expect(inner.data.get(QUEUE_KEY)).toBe(sealed);
  });

  test("rotation moves writes to a new kid and keeps old values readable", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const store = encrypted(inner, { keyStore });
    await store.setItem(QUEUE_KEY, QUEUE_JSON);
    expect(inner.data.get(QUEUE_KEY)).toContain(`${ENCRYPTED_VALUE_PREFIX_V2}k1:`);
    await rotateUserKeyring(keyStore, counterRandom(), "user-1");
    const fresh = encrypted(inner, { keyStore });
    expect(await fresh.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    await fresh.setItem(QUEUE_KEY, "[]");
    expect(inner.data.get(QUEUE_KEY)).toContain(`${ENCRYPTED_VALUE_PREFIX_V2}k2:`);
    expect(await fresh.getItem(QUEUE_KEY)).toBe("[]");
  });

  test("an aged keyring rotates automatically on load", async () => {
    const inner = memoryStore();
    const keyStore = memoryStore();
    const t0 = 1_700_000_000_000;
    const first = encrypted(inner, { keyStore, now: () => t0, rotationAgeMs: 1_000 });
    await first.setItem(QUEUE_KEY, QUEUE_JSON);
    const later = encrypted(inner, {
      keyStore,
      now: () => t0 + 2_000,
      rotationAgeMs: 1_000,
    });
    expect(await later.getItem(QUEUE_KEY)).toBe(QUEUE_JSON);
    await later.setItem(QUEUE_KEY, "[]");
    expect(inner.data.get(QUEUE_KEY)).toContain(`${ENCRYPTED_VALUE_PREFIX_V2}k2:`);
  });

  test("forged valid-shape plaintext queue op never executes (wave328 retest)", async () => {
    const inner = memoryStore();
    const store = encrypted(inner);
    const scope = { userId: "user-1", orgId: "org-1" };
    const queue = createOfflineQueue(store, scope);
    await queue.enqueue({ kind: "markAllRead" });
    const now = Date.now();
    // Attacker with storage write access replaces the ciphertext with a
    // perfectly valid plaintext operation in the exact queue shape.
    inner.data.set(
      "madrasti.offline.v1.queue.user-1.org-1",
      JSON.stringify([
        {
          id: "forged-1",
          userId: "user-1",
          orgId: "org-1",
          createdAt: now,
          updatedAt: now,
          attempts: 0,
          nextAttemptAt: now,
          status: "pending",
          lastError: null,
          payload: { kind: "closeRegister", sessionId: "sess-forged" },
        },
      ]),
    );
    const reloaded = createOfflineQueue(store, scope);
    expect(await reloaded.list()).toEqual([]);
    const executed: string[] = [];
    await reloaded.flush(async (op) => {
      executed.push(op.id);
    });
    expect(executed).toEqual([]);
    // The forgery is quarantined visibly, not silently swallowed.
    expect(inner.data.has("madrasti.offline.v1.queue.user-1.org-1.corrupt")).toBe(true);
  });
});
