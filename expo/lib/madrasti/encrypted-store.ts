// Encryption at rest for the offline layer (cached reads + write queue).
//
// Before this module both lived in AsyncStorage as plaintext JSON: anyone
// with the device backup, a rooted phone, or the raw storage files could
// read cached school data and queued operations. The session itself was
// already in secure storage; this closes the same hole for offline data.
//
// Scheme: XChaCha20-Poly1305 (@noble/ciphers) under one random 32-byte
// device key, a fresh random 24-byte nonce per write, and the storage key
// itself as AAD — a ciphertext is bound to the exact user+organization
// scope key it was written under and cannot be transplanted to another
// scope (or another entry) without failing authentication. Stored form:
//
//   madrasti.enc.v1:<base64(nonce || ciphertext || poly1305 tag)>
//
// Key custody (wired in session.tsx): on native the key is base64 in
// expo-secure-store (iOS Keychain / Android Keystore), separate from the
// AsyncStorage ciphertexts, so extracting AsyncStorage alone yields
// nothing. On web SecureStore does not exist, so the key sits in
// localStorage (via AsyncStorage) under its own separate key name, next
// to the ciphertexts. That is honestly weaker: it hides data from casual
// inspection and from storage dumps that miss the key entry, but it is
// NOT protection against XSS or any script running in the page, which can
// read both. Native is the real boundary; web is obfuscation.
//
// This module is pure: no native imports. Key loading and randomness are
// injected, so bun tests exercise it without expo-secure-store/expo-crypto
// (session.tsx injects SecureStore/localStorage + expo-crypto).
//
// Failure behaviour, deliberately aligned with the offline layer's
// existing corruption handling (offline-core/offline-queue quarantine
// unparseable bytes under `.corrupt` keys, count them visibly in the
// banner, and remove them only via the explicit discard action):
// - A value with our prefix that fails authentication (tampered byte,
//   transplanted to another key, truncated, or encrypted under a key
//   that no longer exists) is returned VERBATIM, never null and never
//   deleted here. The caller's JSON.parse then fails and the existing
//   machinery quarantines those exact bytes as visible corruption with
//   an explicit discard path. Returning null instead would silently
//   swallow the write queue (load() would see "empty" and the next save
//   would overwrite queued operations); throwing would wedge the queue
//   forever with no recovery UI, because discard operates on the
//   quarantine. Verbatim return is the only option that is both visible
//   and explicitly handleable. `onAuthFailure` is notified for logging.
// - A value WITHOUT our prefix is legacy plaintext from before this
//   module: it is returned as-is once and rewritten encrypted in place,
//   so an existing queue survives the upgrade with no loss. (Legacy
//   values are JSON objects/arrays; none can start with our prefix.)
//   If the migration rewrite fails, the plaintext is still returned and
//   migration retries on the next read — a failed upgrade must not eat
//   queued writes. New writes never fall back to plaintext: setItem
//   throws if the key or randomness is unavailable.
// - Key loading fails closed: a stored key that is malformed, or a key
//   store read that errors, throws instead of silently generating a
//   fresh key (which would orphan every existing ciphertext). A new key
//   is generated only when the key store definitively reports absence.
//   If the key was genuinely deleted while ciphertexts remain, those
//   values take the verbatim-corruption path above — visible, preserved,
//   explicitly discardable, never silently dropped.

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { bytesToUtf8, concatBytes, utf8ToBytes } from "@noble/ciphers/utils.js";

import type { KeyValueStore } from "./secure-storage";

/** Versioned prefix marking an encrypted value; anything else is legacy. */
export const ENCRYPTED_VALUE_PREFIX = "madrasti.enc.v1:";

/**
 * Key-store entry holding the base64 device key. Separate from every
 * offline data key; characters are within expo-secure-store's allowed set.
 */
export const OFFLINE_ENCRYPTION_KEY_NAME = "madrasti.offline.enckey.v1";

const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;

/** The stored device key exists but is unusable; never auto-regenerated. */
export class EncryptionKeyError extends Error {
  readonly code = "offline_encryption_key_invalid";
  constructor(message: string) {
    super(message);
    this.name = "EncryptionKeyError";
  }
}

// Manual base64 (standard alphabet, padded): the Expo tsconfig has no DOM
// lib (no btoa/atob types) and Hermes cannot be assumed to provide them,
// same reason logic.ts decodes base64url by hand. Decoding is strict —
// any invalid character, bad padding, or non-canonical form returns null
// so malformed stored bytes take the corruption path, not a guess.
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = i + 1 < bytes.length ? (bytes[i + 1] as number) : 0;
    const c = i + 2 < bytes.length ? (bytes[i + 2] as number) : 0;
    out += BASE64_ALPHABET[a >> 2];
    out += BASE64_ALPHABET[((a & 0x03) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[((b & 0x0f) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? BASE64_ALPHABET[c & 0x3f] : "=";
  }
  return out;
}

export function base64ToBytes(value: string): Uint8Array | null {
  if (value.length === 0 || value.length % 4 !== 0) return null;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array((value.length / 4) * 3 - padding);
  let pos = 0;
  for (let i = 0; i < value.length; i += 4) {
    let acc = 0;
    for (let j = 0; j < 4; j += 1) {
      const char = value[i + j] as string;
      if (char === "=") {
        // Padding is only legal in the final group, in the last slots.
        if (i + 4 !== value.length || j < 4 - padding) return null;
        acc <<= 6;
      } else {
        const digit = BASE64_ALPHABET.indexOf(char);
        if (digit < 0) return null;
        acc = (acc << 6) | digit;
      }
    }
    if (pos < bytes.length) bytes[pos++] = (acc >> 16) & 0xff;
    if (pos < bytes.length) bytes[pos++] = (acc >> 8) & 0xff;
    if (pos < bytes.length) bytes[pos++] = acc & 0xff;
  }
  // Canonical-form check: rejects non-zero padding bits and any other
  // encoding our writer would never produce.
  if (bytesToBase64(bytes) !== value) return null;
  return bytes;
}

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) {
    throw new EncryptionKeyError(`Encryption key must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
}

/**
 * Encrypt one value for `storageKey` (the AAD). Pure and deterministic
 * given key+nonce; callers must supply a fresh random nonce per write.
 * Throws on a wrong-sized key/nonce — programmer error, not data error.
 */
export function encryptValue(
  key: Uint8Array,
  storageKey: string,
  plaintext: string,
  nonce: Uint8Array,
): string {
  assertKey(key);
  if (nonce.length !== NONCE_BYTES) {
    throw new EncryptionKeyError(`Nonce must be ${NONCE_BYTES} bytes, got ${nonce.length}`);
  }
  const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(storageKey));
  const sealed = cipher.encrypt(utf8ToBytes(plaintext));
  return ENCRYPTED_VALUE_PREFIX + bytesToBase64(concatBytes(nonce, sealed));
}

/**
 * Decrypt a value produced by encryptValue for the same `storageKey`.
 * Returns null for anything that is not an authentic ciphertext for this
 * key+storageKey: missing prefix, malformed base64, truncation, a
 * tampered byte, a different AAD (transplant), or the wrong device key.
 * Throws only on a wrong-sized key (programmer error).
 */
export function decryptValue(key: Uint8Array, storageKey: string, stored: string): string | null {
  assertKey(key);
  if (!stored.startsWith(ENCRYPTED_VALUE_PREFIX)) return null;
  const blob = base64ToBytes(stored.slice(ENCRYPTED_VALUE_PREFIX.length));
  if (!blob || blob.length < NONCE_BYTES + TAG_BYTES) return null;
  const nonce = blob.slice(0, NONCE_BYTES);
  const sealed = blob.slice(NONCE_BYTES);
  try {
    const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(storageKey));
    return bytesToUtf8(cipher.decrypt(sealed));
  } catch {
    // Poly1305 authentication failure (or invalid UTF-8, impossible for
    // values we wrote): data corruption/tampering, reported as null.
    return null;
  }
}

export type RandomBytes = (byteCount: number) => Promise<Uint8Array>;

/**
 * Load the device key from `keyStore`, generating and persisting one only
 * when the store definitively has none. Read errors and malformed stored
 * keys throw (fail closed — see header). Callers must single-flight this
 * (createEncryptedStore memoizes it): two concurrent first-run calls
 * could each generate a key and the loser's ciphertexts would orphan.
 */
export async function loadOrCreateEncryptionKey(
  keyStore: KeyValueStore,
  randomBytes: RandomBytes,
  keyName: string = OFFLINE_ENCRYPTION_KEY_NAME,
): Promise<Uint8Array> {
  const existing = await keyStore.getItem(keyName);
  if (existing !== null) {
    const key = base64ToBytes(existing);
    if (!key || key.length !== KEY_BYTES) {
      throw new EncryptionKeyError(
        "Stored offline encryption key is malformed; refusing to regenerate over existing data",
      );
    }
    return key;
  }
  const key = await randomBytes(KEY_BYTES);
  assertKey(key);
  await keyStore.setItem(keyName, bytesToBase64(key));
  return key;
}

export type EncryptedStoreDeps = {
  /** Single-flighted by createEncryptedStore; see loadOrCreateEncryptionKey. */
  loadKey: () => Promise<Uint8Array>;
  /** CSPRNG (expo-crypto getRandomBytesAsync in the app). */
  randomBytes: RandomBytes;
  /** Notified when a prefixed value fails authentication (logging only). */
  onAuthFailure?: (storageKey: string) => void;
};

/**
 * Wrap a key-value store (AsyncStorage in the app) so every value is
 * encrypted at rest. Keys themselves are unchanged — getAllKeys passes
 * through verbatim, so scope enumeration, sign-out clearing, and size
 * caps keep working exactly as before. removeItem needs no key, so
 * clearing still works even if the key store is broken.
 */
export function createEncryptedStore(
  inner: KeyValueStore,
  deps: EncryptedStoreDeps,
): KeyValueStore {
  let keyPromise: Promise<Uint8Array> | null = null;
  function loadKey(): Promise<Uint8Array> {
    if (!keyPromise) {
      const pending = deps.loadKey();
      keyPromise = pending;
      // A transient key-store failure must not wedge the store for the
      // process lifetime; the next operation retries the load. (The
      // failure itself still propagates to the current caller.)
      pending.catch(() => {
        if (keyPromise === pending) keyPromise = null;
      });
    }
    return keyPromise;
  }

  async function encryptFor(storageKey: string, plaintext: string): Promise<string> {
    const [key, nonce] = await Promise.all([loadKey(), deps.randomBytes(NONCE_BYTES)]);
    return encryptValue(key, storageKey, plaintext, nonce);
  }

  const store: KeyValueStore = {
    getItem: async (storageKey) => {
      const raw = await inner.getItem(storageKey);
      if (raw === null) return null;
      if (!raw.startsWith(ENCRYPTED_VALUE_PREFIX)) {
        // Legacy plaintext: return it once, rewrite it encrypted in
        // place. Best-effort — on failure the plaintext still serves
        // this read (no queue loss) and migration retries next read.
        // The offline layer serializes operations per key, so this
        // rewrite cannot race a newer value for the same key.
        try {
          await inner.setItem(storageKey, await encryptFor(storageKey, raw));
        } catch {
          // Key store temporarily unavailable; value stays legacy for now.
        }
        return raw;
      }
      const plaintext = decryptValue(await loadKey(), storageKey, raw);
      if (plaintext === null) {
        // Tampered/transplanted/keyless ciphertext: hand the exact
        // stored bytes to the caller so the offline layer quarantines
        // them as visible corruption (see header). Never null (would
        // swallow the queue), never delete here.
        deps.onAuthFailure?.(storageKey);
        return raw;
      }
      return plaintext;
    },
    setItem: async (storageKey, value) => {
      // Throws if key/randomness is unavailable: fail closed, never
      // write plaintext as a fallback.
      await inner.setItem(storageKey, await encryptFor(storageKey, value));
    },
    removeItem: (storageKey) => inner.removeItem(storageKey),
  };
  if (inner.getAllKeys) {
    const getAllKeys = inner.getAllKeys;
    store.getAllKeys = () => getAllKeys();
  }
  return store;
}
