// Encryption at rest for the offline layer (cached reads + write queue).
//
// Scheme v2 (current writes): XChaCha20-Poly1305 (@noble/ciphers) under a
// PER-USER keyring kept in SecureStore (iOS Keychain / Android Keystore,
// WHEN_UNLOCKED_THIS_DEVICE_ONLY on iOS — wired in session.tsx), a fresh
// random 24-byte nonce per write, and storageKey + key id as AAD, so a
// ciphertext is bound to the exact user+organization scope key and key
// generation it was written under. The sealed plaintext is a wrapper
// { v: 2, seq, data } where seq is a per-key monotonic counter whose
// high-water mark lives in SecureStore, apart from the ciphertexts:
//
//   madrasti.enc.v2.<kid>:<base64(nonce || ciphertext || poly1305 tag)>
//
// Freshness: a replayed older copy of a value (restored backup, copied
// storage file) carries seq below the high-water mark and is rejected as
// visible corruption; removeItem bumps the mark as a tombstone, so a
// deleted value cannot be resurrected by replaying its last copy either.
// A crash between the ciphertext write and the high-water update leaves
// seq = mark + 1, which is accepted and advances the mark (self-heal).
//
// Legacy values and the one-time migration (the hole this closes: before,
// plaintext was accepted forever, so anyone who could write AsyncStorage
// could inject a forged queue/cache that the app would trust):
// - On first access the store scans every offline DATA key on the
//   device (cache/queue layouts only — AsyncStorage is shared with the
//   web Supabase session, primer/motion/locale keys, and on web with
//   this module's own keyring/marker/high-water entries, and none of
//   those foreign/bookkeeping keys is ever read or rewritten here),
//   grouped by user, rewrites legacy plaintext and v1 ciphertexts (the
//   old single device key) as v2 under each user's own keyring, and only
//   then sets a per-user migration marker in SecureStore. The scan is
//   single-flighted and every get/set/remove waits for it, so migration
//   cannot race a concurrent write in this process; each value is also
//   re-read before its rewrite so a value changed mid-scan is migrated
//   in its newest form, never overwritten with a stale copy.
// - After the marker, a value without our prefix is NEVER served: it is
//   returned verbatim so the offline layer quarantines those exact bytes
//   as visible corruption (banner count + explicit discard), exactly
//   like a tampered ciphertext. It is never deleted or rewritten here.
// - v1 ciphertexts are readable ONLY during the one-time migration
//   scan, before the segment's marker exists (wave335 Expo-4). They
//   carry no seq/freshness wrapper, so accepting one after migration
//   was a rollback window: replaying an old v1 copy resurrected stale
//   queue/cache state and re-sealed it as fresh v2. After the marker a
//   v1 value takes the corruption path exactly like plaintext, and
//   once a migration scan completes for every segment the legacy
//   device key itself is deleted (retired), so no later transplant
//   can authenticate either. The legacy key is never regenerated.
// - A per-user keyring is generated only when no migration marker
//   exists for that user (a v2 value without marker or keyring can only
//   be a transplant/forgery or a double wipe — either way nothing
//   recoverable is orphaned, and it must not poison the user's keyring
//   generation forever). If the keyring is missing while the marker
//   remains (Android Keystore key lost, SecureStore wiped), key
//   loading throws EncryptionKeyError and reads return the stored bytes
//   verbatim — generating a replacement would silently orphan every
//   existing ciphertext, so it never happens.
// - Key rotation: a keyring older than ROTATION_AGE_MS rotates on load
//   (new kid for writes; old kids retained for reads, since queued
//   values may not be rewritten for a long time). rotateUserKeyring is
//   the explicit path. Growth is bounded (wave335 Expo-12): past
//   MAX_KEYRING_KEYS the store scans the segment's values, re-seals
//   every value still under an old kid under the current kid, and
//   only then prunes kids no remaining value uses — a value that
//   cannot be decrypted keeps its kid (no proof, no prune). Without
//   this, ~30 rotations would push the keyring JSON past SecureStore's
//   ~2 KB value limit and every later persist would fail.
//
// Key/marker/high-water entry names in SecureStore are opaque hashes —
// they reveal neither the user id nor the entry name. AsyncStorage key
// names themselves still embed user/organization ids and entry names:
// the offline layer enumerates them for sign-out clearing, size caps and
// index rebuilds, and hashing them would need a durable reverse index
// whose loss would strand data. UUIDs and entry kinds are metadata, not
// content; that residual exposure is documented, not hidden.
//
// Web: SecureStore does not exist, so keyring/marker/high-water live in
// localStorage next to the ciphertexts. That is obfuscation, not a
// boundary: script in the page, or anyone who can edit localStorage, can
// delete the marker/high-water and reopen the plaintext/rollback
// windows. Native is the real boundary; web is honestly weaker.
//
// This module is pure: no native imports. The key store and randomness
// are injected (session.tsx injects SecureStore/localStorage +
// expo-crypto), so bun tests exercise it without native modules.
//
// Failure behaviour, aligned with the offline layer's corruption
// handling (quarantine under `.corrupt`, visible count, explicit
// discard): authentic-but-unreadable values (tampered, transplanted,
// rolled back, plaintext after migration, key lost) are returned
// VERBATIM — never null (that would swallow the queue), never deleted
// here, never served as data. Transient key-store failures throw
// instead, so nothing is quarantined or overwritten on a hiccup; the
// stored bytes stay put and the next operation retries. New writes fail
// closed: setItem throws if the keyring, marker, or high-water cannot
// be read/written, and never falls back to plaintext. removeItem always
// deletes (sign-out wipe must work with a broken key store); its
// tombstone is best-effort for the same reason.

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { bytesToUtf8, concatBytes, utf8ToBytes } from "@noble/ciphers/utils.js";

import type { KeyValueStore } from "./secure-storage";

/** Legacy v1 prefix (single device key, no seq wrapper). Read-only now. */
export const ENCRYPTED_VALUE_PREFIX = "madrasti.enc.v1:";
/** Current prefix; the key id follows: `madrasti.enc.v2.<kid>:…`. */
export const ENCRYPTED_VALUE_PREFIX_V2 = "madrasti.enc.v2.";
/**
 * Returned instead of unauthenticated bytes (tampered, transplanted,
 * rolled-back, or plaintext after the migration marker). The raw bytes
 * must NEVER reach the offline layer: a forged value can be perfectly
 * valid JSON in the queue/cache shape, and returning it verbatim would
 * let it parse and execute as if the user queued it (wave328 retest of
 * wave324 item 3). This marker is not JSON, so the offline layer
 * quarantines it visibly; the SHA-256 fingerprint identifies the exact
 * rejected bytes, which stay untouched in the inner store.
 */
export const CORRUPT_VALUE_PREFIX = "madrasti.enc.corrupt:";

/**
 * Legacy device-key entry (v1). Read and migrated away from; a new one
 * is never generated, because that would orphan v1 ciphertexts.
 */
export const OFFLINE_ENCRYPTION_KEY_NAME = "madrasti.offline.enckey.v1";

/** Rotate a user keyring when its current key is older than this. */
export const KEY_ROTATION_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Keyring size ceiling (wave335 Expo-12): each kid costs ~55 bytes of
 * JSON (44-char base64 key + kid + punctuation), so 12 kids stay well
 * under SecureStore's ~2 KB value limit with room for metadata.
 */
export const MAX_KEYRING_KEYS = 12;

/** The kid a v2 value was sealed under, or null for non-v2 values. */
export function v2KidOf(stored: string): string | null {
  if (!stored.startsWith(ENCRYPTED_VALUE_PREFIX_V2)) return null;
  const rest = stored.slice(ENCRYPTED_VALUE_PREFIX_V2.length);
  const colon = rest.indexOf(":");
  if (colon <= 0) return null;
  const kid = rest.slice(0, colon);
  return /^k[0-9]+$/.test(kid) ? kid : null;
}

const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;

/** The stored key material exists but is unusable, or is missing over data. */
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

// SHA-256, implemented here because @noble/ciphers ships no hash and
// expo-crypto's digest is async/native. Used only to derive opaque
// SecureStore entry names from user ids / storage keys (not for MACs —
// Poly1305 above is the integrity mechanism), so it must be a real
// collision-resistant hash: a collision would alias two users' keyrings
// or two keys' high-water marks. Verified against FIPS 180-4 vectors in
// the tests.
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export function sha256Hex(text: string): string {
  const bytes = utf8ToBytes(text);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 2 ** 32));
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        rotr(w[i - 15] as number, 7) ^
        rotr(w[i - 15] as number, 18) ^
        ((w[i - 15] as number) >>> 3);
      const s1 =
        rotr(w[i - 2] as number, 17) ^ rotr(w[i - 2] as number, 19) ^ ((w[i - 2] as number) >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + (SHA256_K[i] as number) + (w[i] as number)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = ((h[0] as number) + a) >>> 0;
    h[1] = ((h[1] as number) + b) >>> 0;
    h[2] = ((h[2] as number) + c) >>> 0;
    h[3] = ((h[3] as number) + d) >>> 0;
    h[4] = ((h[4] as number) + e) >>> 0;
    h[5] = ((h[5] as number) + f) >>> 0;
    h[6] = ((h[6] as number) + g) >>> 0;
    h[7] = ((h[7] as number) + hh) >>> 0;
  }
  return h.map((word) => word.toString(16).padStart(8, "0")).join("");
}

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) {
    throw new EncryptionKeyError(`Encryption key must be ${KEY_BYTES} bytes, got ${key.length}`);
  }
}

/**
 * Encrypt one value for `storageKey` (the AAD) in the legacy v1 form.
 * Pure and deterministic given key+nonce. Kept for reading/migrating v1
 * values and for tests; new writes use the v2 wrapper below.
 */
export function corruptMarker(raw: string): string {
  return `${CORRUPT_VALUE_PREFIX}${sha256Hex(raw)}`;
}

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
 * Decrypt a v1 value for the same `storageKey`. Returns null for
 * anything that is not an authentic v1 ciphertext for this
 * key+storageKey. Throws only on a wrong-sized key (programmer error).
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
    return null;
  }
}

export type RandomBytes = (byteCount: number) => Promise<Uint8Array>;

/**
 * The user segment of an offline storage key, or null for keys outside
 * the offline layout. Real keys: `madrasti.offline.v1.cache|queue.
 * <user>.<org>…`; the pre-v1 test/legacy layout put the kind before the
 * version. Segments are encodeURIComponent-escaped by offline-core, so
 * the segment never contains a raw dot.
 */
export function scopeUserSegment(storageKey: string): string | null {
  const parts = storageKey.split(".");
  if (parts[0] !== "madrasti" || parts[1] !== "offline") return null;
  if (parts[2] === "v1" && (parts[3] === "cache" || parts[3] === "queue")) {
    return parts[4] ?? null;
  }
  if ((parts[2] === "cache" || parts[2] === "queue") && parts[3] === "v1") {
    return parts[4] ?? null;
  }
  return null;
}

/**
 * Whether a key in the shared AsyncStorage is an offline data key the
 * migration scan may touch. The `madrasti.offline.*` prefix alone is
 * NOT enough: on web the key store is the same AsyncStorage, so the
 * keyring/marker/high-water/legacy-key entries below share that prefix
 * and encrypting them would destroy the very material migration needs.
 * Foreign keys sharing the store (the web Supabase session,
 * primer/motion/locale/org keys) are likewise excluded. Only the
 * cache/queue layouts with a real user segment are data.
 */
export function isOfflineDataKey(storageKey: string): boolean {
  if (!storageKey.startsWith("madrasti.offline.")) return false;
  const segment = scopeUserSegment(storageKey);
  return segment !== null && segment.length > 0;
}

/** Opaque SecureStore names: hashes, never user ids or entry names. */
export function keyringNameFor(userSegment: string): string {
  return `madrasti.offline.kr.v2.${sha256Hex(userSegment).slice(0, 32)}`;
}
export function migrationMarkerNameFor(userSegment: string): string {
  return `madrasti.offline.migrated.v2.${sha256Hex(userSegment).slice(0, 32)}`;
}
export function highWaterNameFor(storageKey: string): string {
  return `madrasti.offline.hw.v2.${sha256Hex(storageKey).slice(0, 32)}`;
}

/**
 * Delete key material and REPORT completeness (pentest5): wipe-all
 * must never claim the device is clean while a keyring/marker/
 * high-water deletion failed and surviving key material can still
 * decrypt remnant ciphertext. Every name is attempted; the result
 * is true only when all deletions succeeded.
 */
export async function deleteKeyMaterial(
  keyStore: KeyValueStore,
  names: Iterable<string>,
): Promise<boolean> {
  let complete = true;
  for (const name of names) {
    try {
      await keyStore.removeItem(name);
    } catch {
      complete = false;
    }
  }
  return complete;
}

/**
 * High-water mark retention (pentest5): marks are stored as
 * `seq:updatedAtMs` (legacy bare `seq` still parses). A mark whose
 * data key no longer exists is a delete tombstone; after this long
 * it may be swept where the key store can enumerate (web), bounding
 * mark growth across scopes/users. Native SecureStore cannot
 * enumerate, so there marks are bounded only by wipe-all collection
 * — an honest platform limit, not a silent claim. Sweeping a
 * tombstone ends rollback protection for that deleted key, which is
 * why the window is long.
 */
export const HIGH_WATER_TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const HIGH_WATER_PREFIX = "madrasti.offline.hw.v2.";

export type UserKeyring = {
  currentKid: string;
  /** kid -> key bytes. Old kids stay for reads after rotation. */
  keys: ReadonlyMap<string, Uint8Array>;
  createdAt: number;
  rotatedAt: number;
};

type StoredKeyring = {
  v: 2;
  current: string;
  createdAt: number;
  rotatedAt: number;
  keys: Record<string, string>;
};

function parseKeyring(raw: string): UserKeyring {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const record =
    typeof parsed === "object" && parsed !== null ? (parsed as Partial<StoredKeyring>) : null;
  if (
    !record ||
    record.v !== 2 ||
    typeof record.current !== "string" ||
    typeof record.createdAt !== "number" ||
    typeof record.rotatedAt !== "number" ||
    typeof record.keys !== "object" ||
    record.keys === null
  ) {
    throw new EncryptionKeyError(
      "Stored offline keyring is malformed; refusing to regenerate over existing data",
    );
  }
  const keys = new Map<string, Uint8Array>();
  for (const [kid, encoded] of Object.entries(record.keys)) {
    const key = typeof encoded === "string" ? base64ToBytes(encoded) : null;
    if (!key || key.length !== KEY_BYTES || !/^k[0-9]+$/.test(kid)) {
      throw new EncryptionKeyError(
        "Stored offline keyring is malformed; refusing to regenerate over existing data",
      );
    }
    keys.set(kid, key);
  }
  if (!keys.has(record.current)) {
    throw new EncryptionKeyError(
      "Stored offline keyring is malformed; refusing to regenerate over existing data",
    );
  }
  return {
    currentKid: record.current,
    keys,
    createdAt: record.createdAt,
    rotatedAt: record.rotatedAt,
  };
}

async function persistKeyring(
  keyStore: KeyValueStore,
  userSegment: string,
  keyring: UserKeyring,
): Promise<void> {
  const stored: StoredKeyring = {
    v: 2,
    current: keyring.currentKid,
    createdAt: keyring.createdAt,
    rotatedAt: keyring.rotatedAt,
    keys: Object.fromEntries(
      [...keyring.keys.entries()].map(([kid, key]) => [kid, bytesToBase64(key)]),
    ),
  };
  await keyStore.setItem(keyringNameFor(userSegment), JSON.stringify(stored));
}

function nextKid(keyring: UserKeyring): string {
  let max = 0;
  for (const kid of keyring.keys.keys()) max = Math.max(max, Number(kid.slice(1)));
  return `k${max + 1}`;
}

/**
 * Load one user's keyring, generating it only when the caller has proven
 * no migration marker exists for that user
 * (`mayGenerate`). Missing-over-data and malformed keyrings throw
 * EncryptionKeyError; key-store read errors propagate. An aged current
 * key rotates here (writes move to a fresh kid, old kids stay readable).
 */
export async function loadOrCreateUserKeyring(
  keyStore: KeyValueStore,
  randomBytes: RandomBytes,
  userSegment: string,
  options: { mayGenerate: boolean; now?: number; rotationAgeMs?: number },
): Promise<UserKeyring> {
  const now = options.now ?? Date.now();
  const existing = await keyStore.getItem(keyringNameFor(userSegment));
  if (existing === null) {
    if (!options.mayGenerate) {
      throw new EncryptionKeyError(
        "Offline encryption key is missing while encrypted data remains; refusing to generate a replacement that would orphan it",
      );
    }
    const key = await randomBytes(KEY_BYTES);
    assertKey(key);
    const keyring: UserKeyring = {
      currentKid: "k1",
      keys: new Map([["k1", key]]),
      createdAt: now,
      rotatedAt: now,
    };
    await persistKeyring(keyStore, userSegment, keyring);
    return keyring;
  }
  const keyring = parseKeyring(existing);
  const rotationAgeMs = options.rotationAgeMs ?? KEY_ROTATION_AGE_MS;
  if (now - keyring.rotatedAt > rotationAgeMs) {
    return rotateUserKeyring(keyStore, randomBytes, userSegment, keyring, now);
  }
  return keyring;
}

/** Explicit rotation: fresh kid for writes, every old kid kept for reads. */
export async function rotateUserKeyring(
  keyStore: KeyValueStore,
  randomBytes: RandomBytes,
  userSegment: string,
  current?: UserKeyring,
  now: number = Date.now(),
): Promise<UserKeyring> {
  const keyring =
    current ??
    (await loadOrCreateUserKeyring(keyStore, randomBytes, userSegment, {
      mayGenerate: false,
      now,
      rotationAgeMs: Number.POSITIVE_INFINITY,
    }));
  const kid = nextKid(keyring);
  const key = await randomBytes(KEY_BYTES);
  assertKey(key);
  const rotated: UserKeyring = {
    currentKid: kid,
    keys: new Map([...keyring.keys.entries(), [kid, key]]),
    createdAt: keyring.createdAt,
    rotatedAt: now,
  };
  await persistKeyring(keyStore, userSegment, rotated);
  return rotated;
}

/**
 * Drop kids not in `keepKids` (the current kid is always kept) and
 * persist. Caller must have PROVEN no stored value needs a dropped
 * kid (see the scan in createEncryptedStore); this helper only does
 * the bookkeeping. Returns the pruned keyring, or the original when
 * nothing could go.
 */
export async function pruneUserKeyring(
  keyStore: KeyValueStore,
  userSegment: string,
  keyring: UserKeyring,
  keepKids: ReadonlySet<string>,
): Promise<UserKeyring> {
  const keys = new Map(
    [...keyring.keys.entries()].filter(([kid]) => kid === keyring.currentKid || keepKids.has(kid)),
  );
  if (keys.size === keyring.keys.size) return keyring;
  const pruned: UserKeyring = { ...keyring, keys };
  await persistKeyring(keyStore, userSegment, pruned);
  return pruned;
}

/**
 * Legacy single-device-key loader, retained for migration tooling and
 * tests. The store itself never calls this to generate: a missing
 * legacy key over v1 data must surface as corruption, not a fresh key.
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

type SealedWrapper = { v: 2; seq: number; data: string };

function encryptV2(
  keyring: UserKeyring,
  storageKey: string,
  plaintext: string,
  seq: number,
  nonce: Uint8Array,
): string {
  const kid = keyring.currentKid;
  const key = keyring.keys.get(kid) as Uint8Array;
  if (nonce.length !== NONCE_BYTES) {
    throw new EncryptionKeyError(`Nonce must be ${NONCE_BYTES} bytes, got ${nonce.length}`);
  }
  const wrapper: SealedWrapper = { v: 2, seq, data: plaintext };
  const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(`${storageKey}\n${kid}`));
  const sealed = cipher.encrypt(utf8ToBytes(JSON.stringify(wrapper)));
  return `${ENCRYPTED_VALUE_PREFIX_V2}${kid}:${bytesToBase64(concatBytes(nonce, sealed))}`;
}

function decryptV2(keyring: UserKeyring, storageKey: string, stored: string): SealedWrapper | null {
  const rest = stored.slice(ENCRYPTED_VALUE_PREFIX_V2.length);
  const colon = rest.indexOf(":");
  if (colon <= 0) return null;
  const kid = rest.slice(0, colon);
  const key = keyring.keys.get(kid);
  if (!key) return null;
  const blob = base64ToBytes(rest.slice(colon + 1));
  if (!blob || blob.length < NONCE_BYTES + TAG_BYTES) return null;
  try {
    const cipher = xchacha20poly1305(
      key,
      blob.slice(0, NONCE_BYTES),
      utf8ToBytes(`${storageKey}\n${kid}`),
    );
    const parsed: unknown = JSON.parse(bytesToUtf8(cipher.decrypt(blob.slice(NONCE_BYTES))));
    if (typeof parsed !== "object" || parsed === null) return null;
    const wrapper = parsed as Partial<SealedWrapper>;
    if (
      wrapper.v !== 2 ||
      typeof wrapper.seq !== "number" ||
      !Number.isInteger(wrapper.seq) ||
      wrapper.seq < 1 ||
      typeof wrapper.data !== "string"
    ) {
      return null;
    }
    return wrapper as SealedWrapper;
  } catch {
    return null;
  }
}

export type EncryptedStoreDeps = {
  /**
   * SecureStore on native (WHEN_UNLOCKED_THIS_DEVICE_ONLY), localStorage
   * on web. Holds per-user keyrings, migration markers, high-water
   * marks, and the legacy device key.
   */
  keyStore: KeyValueStore;
  /** CSPRNG (expo-crypto getRandomBytesAsync in the app). */
  randomBytes: RandomBytes;
  /** Notified when a stored value is rejected as corruption (logging). */
  onAuthFailure?: (storageKey: string) => void;
  now?: () => number;
  rotationAgeMs?: number;
};

export type EncryptedStore = KeyValueStore & {
  /**
   * Forget every memoized piece of key material (pentest3-7, adapted
   * to per-user keyrings): wipe-all deletes the stored keyrings,
   * migration markers, high-water marks and the legacy device key
   * for crypto-shredding, so the in-memory copies must go too —
   * otherwise writes later in the same process seal under a keyring
   * that no longer exists in the key store and become undecryptable
   * after the next restart, and a memoized migration marker would
   * refuse to generate a fresh keyring over the wiped device. The
   * next operation reloads (or recreates and persists) keyrings and
   * markers through the key store, and re-runs the migration gate
   * from scratch. Per-key operation chains are kept: they carry no
   * key material, and dropping them would break serialization.
   */
  resetKey: () => void;
};

/**
 * Wrap a key-value store (AsyncStorage in the app) so every value is
 * encrypted at rest under its user's keyring. Keys themselves are
 * unchanged — getAllKeys passes through verbatim, so scope enumeration,
 * sign-out clearing, and size caps keep working exactly as before.
 */
export function createEncryptedStore(
  inner: KeyValueStore,
  deps: EncryptedStoreDeps,
): EncryptedStore {
  const now = deps.now ?? Date.now;
  const keyrings = new Map<string, Promise<UserKeyring>>();
  const markers = new Map<string, Promise<boolean>>();
  const keyChains = new Map<string, Promise<unknown>>();
  let legacyKeyPromise: Promise<Uint8Array | null> | null = null;
  let migrationPromise: Promise<Set<string>> | null = null;
  /** User segments whose migration failed this process (retry next launch). */
  const migrationFailed = new Set<string>();

  function segmentOf(storageKey: string): string {
    return scopeUserSegment(storageKey) ?? "device";
  }

  function serialized<T>(storageKey: string, work: () => Promise<T>): Promise<T> {
    const previous = keyChains.get(storageKey) ?? Promise.resolve();
    const run = previous.then(work, work);
    keyChains.set(
      storageKey,
      run.catch(() => undefined),
    );
    return run;
  }

  function loadLegacyKey(): Promise<Uint8Array | null> {
    if (!legacyKeyPromise) {
      const pending = (async (): Promise<Uint8Array | null> => {
        const existing = await deps.keyStore.getItem(OFFLINE_ENCRYPTION_KEY_NAME);
        if (existing === null) return null;
        const key = base64ToBytes(existing);
        if (!key || key.length !== KEY_BYTES) {
          throw new EncryptionKeyError(
            "Stored offline encryption key is malformed; refusing to regenerate over existing data",
          );
        }
        // Rewriting through the injected store applies the current
        // accessibility (THIS_DEVICE_ONLY on iOS) to the legacy entry.
        await deps.keyStore.setItem(OFFLINE_ENCRYPTION_KEY_NAME, existing).catch(() => undefined);
        return key;
      })();
      legacyKeyPromise = pending;
      pending.catch(() => {
        if (legacyKeyPromise === pending) legacyKeyPromise = null;
      });
    }
    return legacyKeyPromise;
  }

  function readMarker(userSegment: string): Promise<boolean> {
    let pending = markers.get(userSegment);
    if (!pending) {
      pending = deps.keyStore
        .getItem(migrationMarkerNameFor(userSegment))
        .then((value) => value !== null);
      markers.set(userSegment, pending);
      pending.catch(() => {
        if (markers.get(userSegment) === pending) markers.delete(userSegment);
      });
    }
    return pending;
  }

  async function setMarker(userSegment: string): Promise<void> {
    await deps.keyStore.setItem(migrationMarkerNameFor(userSegment), String(now()));
    markers.set(userSegment, Promise.resolve(true));
  }

  /**
   * Bound keyring growth (wave335 Expo-12): when a keyring exceeds
   * MAX_KEYRING_KEYS, scan this segment's stored values, re-seal any
   * value still under an old kid under the current kid (fresh seq via
   * writeSealed, so freshness only moves forward), then prune kids no
   * remaining value references. A value that fails to decrypt keeps
   * its kid. Best-effort: any failure leaves the keyring untouched
   * and the next load retries; reads/writes never fail for pruning.
   */
  async function maybePruneKeyring(
    userSegment: string,
    keyring: UserKeyring,
  ): Promise<UserKeyring> {
    if (keyring.keys.size <= MAX_KEYRING_KEYS || !inner.getAllKeys) return keyring;
    try {
      const keys = (await inner.getAllKeys()).filter(
        (key) => isOfflineDataKey(key) && scopeUserSegment(key) === userSegment,
      );
      const keep = new Set<string>([keyring.currentKid]);
      for (const storageKey of keys) {
        // Re-seal INSIDE the per-key serialization chain (pentest5):
        // the old check-then-write ran outside it, so a concurrent
        // setItem could land a newer value between the re-read and
        // the re-seal, which then overwrote it with older plaintext
        // (and raced the seq/high-water update). Inside the chain
        // the re-read, decrypt and rewrite are atomic per key.
        const keptKid = await serialized(storageKey, async () => {
          const raw = await inner.getItem(storageKey);
          if (raw === null) return null;
          const kid = v2KidOf(raw);
          if (kid === null || kid === keyring.currentKid) return null;
          const wrapper = decryptV2(keyring, storageKey, raw);
          if (!wrapper) return kid; // cannot prove it is unneeded
          await writeSealed(userSegment, storageKey, wrapper.data, keyring);
          return null;
        }).catch(async () => v2KidOf((await inner.getItem(storageKey).catch(() => null)) ?? ""));
        if (keptKid) keep.add(keptKid);
      }
      return await pruneUserKeyring(deps.keyStore, userSegment, keyring, keep);
    } catch {
      return keyring;
    }
  }

  const pruning = new Set<string>();

  function loadKeyring(userSegment: string): Promise<UserKeyring> {
    let pending = keyrings.get(userSegment);
    if (!pending) {
      pending = (async () => {
        const marker = await readMarker(userSegment);
        return loadOrCreateUserKeyring(deps.keyStore, deps.randomBytes, userSegment, {
          mayGenerate: !marker,
          now: now(),
          rotationAgeMs: deps.rotationAgeMs,
        });
      })();
      keyrings.set(userSegment, pending);
      pending.catch(() => {
        if (keyrings.get(userSegment) === pending) keyrings.delete(userSegment);
      });
      // Prune/re-seal runs AFTER the load resolves, never inside it
      // (pentest5): loadKeyring is awaited from within per-key
      // serialized operations, and the re-seal now joins those same
      // chains — awaiting it here would deadlock the caller's key.
      // Scheduled behind the current operation, it serializes after
      // it. Writes meanwhile use currentKid (always kept); reads use
      // the pre-prune keyring (a superset). On completion the memo
      // swaps to the pruned keyring unless resetKey intervened.
      void pending
        .then((keyring) => {
          if (keyring.keys.size <= MAX_KEYRING_KEYS || pruning.has(userSegment)) return;
          pruning.add(userSegment);
          return maybePruneKeyring(userSegment, keyring)
            .then((pruned) => {
              if (pruned !== keyring && keyrings.get(userSegment) === pending) {
                keyrings.set(userSegment, Promise.resolve(pruned));
              }
            })
            .finally(() => pruning.delete(userSegment));
        })
        .catch(() => undefined);
    }
    return pending;
  }

  async function readHighWater(storageKey: string): Promise<number> {
    const raw = await deps.keyStore.getItem(highWaterNameFor(storageKey));
    if (raw === null) return 0;
    // `seq:updatedAtMs` (pentest5); legacy bare `seq` still parses.
    const seq = Number(raw.split(":")[0]);
    if (!Number.isInteger(seq) || seq < 0) {
      throw new EncryptionKeyError(
        "Stored offline freshness mark is malformed; refusing to serve or overwrite the value",
      );
    }
    return seq;
  }

  async function writeHighWater(storageKey: string, seq: number): Promise<void> {
    await deps.keyStore.setItem(highWaterNameFor(storageKey), `${seq}:${now()}`);
  }

  let highWaterSwept = false;

  /**
   * Bound high-water mark growth (pentest5), once per process and
   * only where both stores enumerate (web): tombstone marks (data
   * key gone) older than HIGH_WATER_TOMBSTONE_TTL_MS are deleted.
   * Marks for live keys and young tombstones are untouched.
   */
  async function sweepHighWaterMarks(): Promise<void> {
    if (highWaterSwept) return;
    highWaterSwept = true;
    if (!deps.keyStore.getAllKeys || !inner.getAllKeys) return;
    try {
      const liveMarks = new Set((await inner.getAllKeys()).map((key) => highWaterNameFor(key)));
      for (const name of await deps.keyStore.getAllKeys()) {
        if (!name.startsWith(HIGH_WATER_PREFIX) || liveMarks.has(name)) continue;
        const raw = await deps.keyStore.getItem(name).catch(() => null);
        const at = raw === null ? Number.NaN : Number(raw.split(":")[1]);
        if (Number.isFinite(at) && now() - at > HIGH_WATER_TOMBSTONE_TTL_MS) {
          await deps.keyStore.removeItem(name).catch(() => undefined);
        }
      }
    } catch {
      // Best-effort cleanup; marks remain correct, just unbounded
      // until the next process.
    }
  }

  /** Encrypt and store one value with the next seq; returns the seq used. */
  async function writeSealed(
    userSegment: string,
    storageKey: string,
    plaintext: string,
    // Pruning re-seals with the keyring it already holds: loadKeyring
    // would return the very promise that is running the prune.
    knownKeyring?: UserKeyring,
  ): Promise<number> {
    const keyring = knownKeyring ?? (await loadKeyring(userSegment));
    const seq = (await readHighWater(storageKey)) + 1;
    const nonce = await deps.randomBytes(NONCE_BYTES);
    await inner.setItem(storageKey, encryptV2(keyring, storageKey, plaintext, seq, nonce));
    // High-water after the ciphertext: a crash in between self-heals on
    // read (seq = mark + 1). If this write itself fails, the value is
    // stored but the caller sees the failure — never a silent success.
    await writeHighWater(storageKey, seq);
    return seq;
  }

  /**
   * One-time device-wide migration: every user's legacy plaintext and
   * v1 offline-data values become v2, then each user's marker is set.
   * The scan is filtered to offline data keys only (isOfflineDataKey):
   * foreign keys sharing AsyncStorage — web Supabase session,
   * primer/motion/locale/org, and this module's own
   * keyring/marker/high-water/legacy-key entries on web — are never
   * grouped, read, or rewritten. Returns the
   * segments that migrated cleanly. A group that fails (key lost, store
   * error) keeps its marker unset and is not retried this process; the
   * caller decides whether its own group failing is fatal.
   */
  function ensureMigrated(): Promise<Set<string>> {
    if (!migrationPromise) {
      migrationPromise = (async () => {
        const done = new Set<string>();
        const keys = inner.getAllKeys ? await inner.getAllKeys().catch(() => []) : [];
        const groups = new Map<string, string[]>();
        for (const key of keys) {
          // Shared storage: only offline data keys migrate. Foreign
          // and bookkeeping keys are skipped untouched (see above).
          if (!isOfflineDataKey(key)) continue;
          const segment = scopeUserSegment(key) as string;
          const group = groups.get(segment) ?? [];
          group.push(key);
          groups.set(segment, group);
        }
        for (const [segment, groupKeys] of groups) {
          if (migrationFailed.has(segment)) continue;
          try {
            if (await readMarker(segment)) {
              done.add(segment);
              continue;
            }
            for (const storageKey of groupKeys) {
              // Re-read per attempt: a value changed mid-scan migrates
              // in its newest form; an already-v2 value is left alone.
              for (let attempt = 0; attempt < 3; attempt += 1) {
                const raw = await inner.getItem(storageKey);
                if (raw === null || raw.startsWith(ENCRYPTED_VALUE_PREFIX_V2)) break;
                if (raw.startsWith(ENCRYPTED_VALUE_PREFIX)) {
                  const legacyKey = await loadLegacyKey().catch(() => null);
                  const plaintext = legacyKey ? decryptValue(legacyKey, storageKey, raw) : null;
                  // Unreadable v1 (key lost/tampered) stays byte-exact
                  // in place for the corrupt-marker path; the marker still
                  // sets below so plaintext is never accepted again.
                  if (plaintext === null) break;
                  if ((await inner.getItem(storageKey)) !== raw) continue;
                  await writeSealed(segment, storageKey, plaintext);
                  break;
                }
                if ((await inner.getItem(storageKey)) !== raw) continue;
                await writeSealed(segment, storageKey, raw);
                break;
              }
            }
            await setMarker(segment);
            done.add(segment);
          } catch {
            migrationFailed.add(segment);
          }
        }
        // Retire the legacy v1 key (wave335 Expo-4) once every group
        // on the device migrated: all v1 values were rewritten as v2
        // or left as corruption-path bytes, and post-marker v1 is
        // refused regardless, so the key can only serve a transplant.
        // A failed group keeps it: its migration retry still needs it.
        if (migrationFailed.size === 0 && done.size === groups.size) {
          await deps.keyStore.removeItem(OFFLINE_ENCRYPTION_KEY_NAME).catch(() => undefined);
          legacyKeyPromise = null;
        }
        return done;
      })();
      // A scan-level failure must not wedge the process; retry next op.
      migrationPromise.catch(() => {
        migrationPromise = null;
      });
    }
    return migrationPromise;
  }

  /**
   * Gate every operation on migration for its user. If this user's
   * migration failed, plaintext cannot be proven pre-migration, so the
   * operation fails closed instead of serving or overwriting blindly —
   * except removeItem, which must always be able to wipe.
   */
  async function gate(storageKey: string): Promise<void> {
    void sweepHighWaterMarks();
    const segment = segmentOf(storageKey);
    if (await readMarker(segment)) return;
    let done = await ensureMigrated();
    if (!done.has(segment) && !migrationFailed.has(segment)) {
      // A segment the first scan never saw (new user, or a value that
      // appeared after it): scan again before deciding it is fresh.
      migrationPromise = null;
      done = await ensureMigrated();
    }
    if (!done.has(segment) && migrationFailed.has(segment)) {
      // One retry per operation: a transient key-store failure during
      // the first scan must not wedge the whole process lifetime.
      migrationFailed.delete(segment);
      migrationPromise = null;
      done = await ensureMigrated();
    }
    if (done.has(segment) || (await readMarker(segment))) return;
    // No stored keys for this segment yet (fresh user): nothing to
    // migrate, but the marker must exist before the first write so a
    // later plaintext injection is rejected from the start. Generating
    // the keyring here also proves the key store works before data does.
    if (!migrationFailed.has(segment)) {
      await loadKeyring(segment);
      await setMarker(segment);
      return;
    }
    throw new EncryptionKeyError(
      "Offline migration could not complete; refusing to serve unmigrated data",
    );
  }

  const store: EncryptedStore = {
    resetKey: () => {
      keyrings.clear();
      markers.clear();
      pruning.clear();
      highWaterSwept = false;
      legacyKeyPromise = null;
      migrationPromise = null;
      migrationFailed.clear();
    },
    getItem: (storageKey) =>
      serialized(storageKey, async () => {
        await gate(storageKey);
        const raw = await inner.getItem(storageKey);
        if (raw === null) return null;
        const segment = segmentOf(storageKey);
        if (raw.startsWith(ENCRYPTED_VALUE_PREFIX_V2)) {
          let keyring: UserKeyring;
          try {
            keyring = await loadKeyring(segment);
          } catch (err) {
            if (err instanceof EncryptionKeyError) {
              deps.onAuthFailure?.(storageKey);
              return corruptMarker(raw);
            }
            throw err;
          }
          const wrapper = decryptV2(keyring, storageKey, raw);
          if (!wrapper) {
            deps.onAuthFailure?.(storageKey);
            return corruptMarker(raw);
          }
          const highWater = await readHighWater(storageKey);
          if (wrapper.seq < highWater) {
            // Rolled back to an older copy (or replayed after delete).
            deps.onAuthFailure?.(storageKey);
            return corruptMarker(raw);
          }
          if (wrapper.seq > highWater) {
            await writeHighWater(storageKey, wrapper.seq).catch(() => undefined);
          }
          return wrapper.data;
        }
        if (raw.startsWith(ENCRYPTED_VALUE_PREFIX)) {
          // Post-marker v1 (wave335 Expo-4): gate() above guarantees
          // this segment migrated, so a v1 value here is a replayed /
          // transplanted pre-migration copy with no freshness seq.
          // Refuse it like plaintext; migration was its only window.
          deps.onAuthFailure?.(storageKey);
          return corruptMarker(raw);
        }
        // Plaintext after the migration marker: forged or restored
        // pre-encryption bytes. Never served, never deleted here — a
        // corrupt marker (not the bytes) goes up for visible quarantine.
        deps.onAuthFailure?.(storageKey);
        return corruptMarker(raw);
      }),
    setItem: (storageKey, value) =>
      serialized(storageKey, async () => {
        await gate(storageKey);
        await writeSealed(segmentOf(storageKey), storageKey, value);
      }),
    removeItem: async (storageKey) => {
      // Wipe must work even with a broken key store, but when migration
      // is merely pending it runs first so deleting one key cannot
      // leave a sibling plaintext key acceptable afterwards.
      await gate(storageKey).catch(() => undefined);
      await serialized(storageKey, async () => {
        const raw = await inner.getItem(storageKey).catch(() => null);
        await inner.removeItem(storageKey);
        if (raw !== null) {
          // Tombstone: replaying the deleted copy now reads as rollback.
          try {
            const highWater = await readHighWater(storageKey);
            await writeHighWater(storageKey, highWater + 1);
          } catch {
            // Best effort: the delete itself already committed.
          }
        }
      });
    },
  };
  if (inner.getAllKeys) {
    const getAllKeys = inner.getAllKeys;
    store.getAllKeys = () => getAllKeys();
  }
  return store;
}
