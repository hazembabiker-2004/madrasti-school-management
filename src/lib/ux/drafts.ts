/**
 * Saved form drafts: autosave, announced restore, expiry (audit item 9).
 *
 * Grades/fees entry today lives in memory behind a dirty flag and
 * `beforeunload`; a closed tab, crash, or dead battery loses a whole
 * class of typing. This module is the storage logic for fixing that,
 * isolated from any screen:
 *
 * Integration (a later, separate change):
 *   const store = createIndexedDbStore();        // src/lib/idb-store.ts
 *   const saver = createDraftAutosaver({ store, identity, scope: `grades:${assessmentId}` });
 *   onChange: saver.schedule(formValues);
 *   on mount: const found = loadDraft(store, identity, scope);
 *             if (found.status === "found") show «استعدنا مسودتك» + formatDraftAgeAr(found.ageMs)
 *   on successful submit: saver.cancel(); deleteDraft(store, identity, scope);
 *   on visibilitychange hidden / pagehide: saver.flush();
 *
 * Isolation and privacy contract:
 * - Every key carries user id AND organization id, and the stored
 *   envelope repeats both: bytes copied under a neighbouring key are
 *   never served to the wrong person or school on a shared device.
 * - Keys live under the existing `madrasti.offline.v1:` prefix with
 *   kind `draft`, in the exact shape `parseOfflineKey` understands, so
 *   the existing sign-out purge (`purgeOffline`) already removes drafts
 *   and a same-user session purge already keeps them. No change to
 *   offline-core is needed for drafts to inherit that behaviour.
 * - Drafts expire (default 7 days, hard cap 14) and expired/corrupt
 *   bytes are deleted on sight, never resurrected.
 * - Only plain JSON form values are stored, size-capped, and any field
 *   whose name looks like a credential (password/token/secret/otp/…)
 *   rejects the whole save: a draft must never become a second home
 *   for secrets. Callers still pass only the fields the form edits —
 *   no whole records, no other people's data beyond the form itself.
 * - A save is verified by read-back; quota/blocked storage reports
 *   failure instead of claiming «حُفظت المسودة» falsely.
 */

import { OFFLINE_PREFIX, type KeyValueStore } from "@/lib/offline-core";

export type DraftIdentity = { userId: string; orgId: string };

export const DRAFT_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DRAFT_MAX_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Per-draft byte cap: a class of grades is kilobytes; this is generous. */
export const DRAFT_MAX_BYTES = 256 * 1024;
export const DRAFT_AUTOSAVE_DELAY_MS = 800;

const SCOPE_MAX_LENGTH = 128;
/** Field names that must never be persisted in a draft, at any depth. */
const SENSITIVE_KEY =
  /pass(word|wd)?|token|secret|api[-_]?key|authorization|otp|session|private[-_]?key|credential/i;

function isIdentity(value: DraftIdentity): boolean {
  return (
    typeof value.userId === "string" &&
    value.userId.trim() !== "" &&
    typeof value.orgId === "string" &&
    value.orgId.trim() !== ""
  );
}

function isScope(scope: string): boolean {
  if (typeof scope !== "string" || scope.trim() === "" || scope.length > SCOPE_MAX_LENGTH) {
    return false;
  }
  // No control characters: scopes end up in keys and logs.
  for (const char of scope) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

/**
 * Storage key for a draft. Segments are URI-encoded so ids/scopes
 * containing ":" cannot forge a neighbouring identity's key. The shape
 * matches `offlineKey(identity, kind, scope)` with kind "draft".
 */
export function draftKey(identity: DraftIdentity, scope: string): string {
  return [
    OFFLINE_PREFIX,
    encodeURIComponent(identity.userId),
    encodeURIComponent(identity.orgId),
    "draft",
    encodeURIComponent(scope),
  ].join(":");
}

type DraftEnvelope = {
  v: 1;
  userId: string;
  orgId: string;
  scope: string;
  savedAt: number;
  expiresAt: number;
  data: unknown;
};

type Validation = { ok: true } | { ok: false; reason: "sensitive-field" | "not-serializable" };

/** Only plain JSON values, and no credential-looking field names. */
function validateDraftData(value: unknown, seen: Set<object>): Validation {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return { ok: true };
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? { ok: true } : { ok: false, reason: "not-serializable" };
  }
  if (typeof value !== "object") return { ok: false, reason: "not-serializable" };
  if (seen.has(value)) return { ok: false, reason: "not-serializable" };
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (const entry of value) {
        const result = validateDraftData(entry, seen);
        if (!result.ok) return result;
      }
      return { ok: true };
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return { ok: false, reason: "not-serializable" };
    }
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) return { ok: false, reason: "sensitive-field" };
      const result = validateDraftData(entry, seen);
      if (!result.ok) return result;
    }
    return { ok: true };
  } finally {
    seen.delete(value);
  }
}

export type SaveDraftResult =
  | { ok: true; savedAt: number; expiresAt: number; bytes: number }
  | {
      ok: false;
      reason:
        | "invalid-identity"
        | "invalid-scope"
        | "sensitive-field"
        | "not-serializable"
        | "too-large"
        | "storage";
    };

export type SaveDraftOptions = {
  /** Lifetime; clamped to (0, DRAFT_MAX_TTL_MS]. Default 7 days. */
  ttlMs?: number;
  now?: number;
  maxBytes?: number;
};

/** Save (or overwrite) one draft. Never throws; failure is reported. */
export function saveDraft(
  store: KeyValueStore,
  identity: DraftIdentity,
  scope: string,
  data: unknown,
  options: SaveDraftOptions = {},
): SaveDraftResult {
  if (!isIdentity(identity)) return { ok: false, reason: "invalid-identity" };
  if (!isScope(scope)) return { ok: false, reason: "invalid-scope" };
  const validation = validateDraftData(data, new Set());
  if (!validation.ok) return validation;
  const savedAt = options.now ?? Date.now();
  const ttlMs = Math.min(
    DRAFT_MAX_TTL_MS,
    Math.max(1, Math.floor(options.ttlMs ?? DRAFT_DEFAULT_TTL_MS)),
  );
  const envelope: DraftEnvelope = {
    v: 1,
    userId: identity.userId,
    orgId: identity.orgId,
    scope,
    savedAt,
    expiresAt: savedAt + ttlMs,
    data,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(envelope);
  } catch {
    return { ok: false, reason: "not-serializable" };
  }
  const bytes = new TextEncoder().encode(serialized).length;
  if (bytes > (options.maxBytes ?? DRAFT_MAX_BYTES)) return { ok: false, reason: "too-large" };
  const key = draftKey(identity, scope);
  try {
    store.set(key, serialized);
    // Read-back proof: blocked/quota storage must not claim success.
    if (store.get(key) !== serialized) return { ok: false, reason: "storage" };
  } catch {
    return { ok: false, reason: "storage" };
  }
  return { ok: true, savedAt, expiresAt: envelope.expiresAt, bytes };
}

export type LoadDraftResult<T> =
  | { status: "found"; data: T; savedAt: number; expiresAt: number; ageMs: number }
  | { status: "missing" }
  | { status: "expired"; savedAt: number; expiresAt: number }
  | { status: "corrupt" };

function parseEnvelope(raw: string): DraftEnvelope | null {
  try {
    const value = JSON.parse(raw) as Partial<DraftEnvelope> | null;
    if (typeof value !== "object" || value === null) return null;
    if (value.v !== 1) return null;
    if (typeof value.userId !== "string" || typeof value.orgId !== "string") return null;
    if (typeof value.scope !== "string") return null;
    if (typeof value.savedAt !== "number" || !Number.isFinite(value.savedAt)) return null;
    if (typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) return null;
    if (!("data" in value)) return null;
    return value as DraftEnvelope;
  } catch {
    return null;
  }
}

/**
 * Load a draft for exactly this user+organization+scope. Expired and
 * corrupt/mismatched bytes are deleted on sight so they can neither be
 * served later nor accumulate. `validate` lets the caller reject a
 * draft whose shape no longer matches the form (treated as corrupt).
 */
export function loadDraft<T>(
  store: KeyValueStore,
  identity: DraftIdentity,
  scope: string,
  options: { now?: number; validate?: (data: unknown) => data is T } = {},
): LoadDraftResult<T> {
  if (!isIdentity(identity) || !isScope(scope)) return { status: "missing" };
  const key = draftKey(identity, scope);
  let raw: string | null;
  try {
    raw = store.get(key);
  } catch {
    return { status: "missing" };
  }
  if (raw === null) return { status: "missing" };
  const envelope = parseEnvelope(raw);
  const remove = () => {
    try {
      store.remove(key);
    } catch {
      // A store that cannot delete will re-report the same status next
      // load; nothing is served either way.
    }
  };
  if (
    envelope === null ||
    envelope.userId !== identity.userId ||
    envelope.orgId !== identity.orgId ||
    envelope.scope !== scope
  ) {
    remove();
    return { status: "corrupt" };
  }
  const now = options.now ?? Date.now();
  if (envelope.expiresAt <= now) {
    remove();
    return { status: "expired", savedAt: envelope.savedAt, expiresAt: envelope.expiresAt };
  }
  if (options.validate && !options.validate(envelope.data)) {
    remove();
    return { status: "corrupt" };
  }
  return {
    status: "found",
    data: envelope.data as T,
    savedAt: envelope.savedAt,
    expiresAt: envelope.expiresAt,
    ageMs: Math.max(0, now - envelope.savedAt),
  };
}

/** Delete one draft (after a successful submit, or on user discard). */
export function deleteDraft(store: KeyValueStore, identity: DraftIdentity, scope: string): void {
  if (!isIdentity(identity) || !isScope(scope)) return;
  try {
    store.remove(draftKey(identity, scope));
  } catch {
    // Expiry and the sign-out purge remain as backstops.
  }
}

export type DraftSummary = { scope: string; savedAt: number; expiresAt: number };

/** Key prefix covering every draft scope of one identity. */
function draftPrefix(identity: DraftIdentity): string {
  return [
    OFFLINE_PREFIX,
    encodeURIComponent(identity.userId),
    encodeURIComponent(identity.orgId),
    "draft",
    "",
  ].join(":");
}

/**
 * Metadata (never contents) of this identity's live drafts, newest
 * first — for a «مسودات محفوظة» list. Other identities' drafts are not
 * touched; this identity's expired/corrupt ones are swept.
 */
export function listDrafts(
  store: KeyValueStore,
  identity: DraftIdentity,
  options: { now?: number } = {},
): DraftSummary[] {
  if (!isIdentity(identity)) return [];
  const prefix = draftPrefix(identity);
  const now = options.now ?? Date.now();
  const summaries: DraftSummary[] = [];
  let keys: string[];
  try {
    keys = store.keys();
  } catch {
    return [];
  }
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    let scope: string;
    try {
      scope = decodeURIComponent(key.slice(prefix.length));
    } catch {
      continue;
    }
    const result = loadDraft(store, identity, scope, { now });
    if (result.status === "found") {
      summaries.push({ scope, savedAt: result.savedAt, expiresAt: result.expiresAt });
    }
  }
  return summaries.sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Remove drafts: one identity's, or every draft on the device when no
 * identity is given. (Sign-out already purges via `purgeOffline`; this
 * is for explicit «حذف المسودات» actions.) Returns how many were removed.
 */
export function purgeDrafts(store: KeyValueStore, identity?: DraftIdentity): number {
  const prefix = identity ? draftPrefix(identity) : `${OFFLINE_PREFIX}:`;
  let removed = 0;
  let keys: string[];
  try {
    keys = store.keys();
  } catch {
    return 0;
  }
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    if (!identity && !key.includes(":draft:")) continue;
    try {
      store.remove(key);
      removed += 1;
    } catch {
      // Keep going; expiry is the backstop.
    }
  }
  return removed;
}

/**
 * Plain Arabic age for the restore banner: «استعدنا مسودتك من قبل
 * 5 دقائق». Latin digits, matching the app's `ar-SD-u-nu-latn` dates.
 */
export function formatDraftAgeAr(ageMs: number): string {
  const minutes = Math.floor(Math.max(0, ageMs) / 60_000);
  if (minutes < 1) return "الآن";
  if (minutes === 1) return "قبل دقيقة";
  if (minutes === 2) return "قبل دقيقتين";
  if (minutes < 60) return `قبل ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "قبل ساعة";
  if (hours === 2) return "قبل ساعتين";
  if (hours < 24) return `قبل ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "قبل يوم";
  if (days === 2) return "قبل يومين";
  return `قبل ${days} يوم`;
}

export type DraftAutosaver = {
  /** Queue the latest values; only the newest is ever written. */
  schedule(data: unknown): void;
  /** Write now if anything is queued (pagehide, submit, unmount). */
  flush(): SaveDraftResult | null;
  /** Drop queued values without writing (form submitted/discarded). */
  cancel(): void;
  pending(): boolean;
};

export type DraftAutosaverOptions = {
  store: KeyValueStore;
  identity: DraftIdentity;
  scope: string;
  /** Debounce window. Default 800ms. */
  delayMs?: number;
  ttlMs?: number;
  now?: () => number;
  onSaved?: (result: Extract<SaveDraftResult, { ok: true }>) => void;
  onError?: (result: Extract<SaveDraftResult, { ok: false }>) => void;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
};

/**
 * Debounced autosave: typing schedules, pausing writes, `flush()`
 * writes immediately. The latest scheduled values always win, a failed
 * write is reported via `onError` (never silently), and nothing is
 * written after `cancel()`.
 */
export function createDraftAutosaver(options: DraftAutosaverOptions): DraftAutosaver {
  const delayMs = Math.max(0, options.delayMs ?? DRAFT_AUTOSAVE_DELAY_MS);
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queued: { data: unknown } | null = null;

  const write = (): SaveDraftResult | null => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (queued === null) return null;
    const { data } = queued;
    queued = null;
    const result = saveDraft(options.store, options.identity, options.scope, data, {
      ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
      now: options.now ? options.now() : Date.now(),
    });
    if (result.ok) options.onSaved?.(result);
    else options.onError?.(result);
    return result;
  };

  return {
    schedule(data) {
      queued = { data };
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        write();
      }, delayMs);
    },
    flush: write,
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      queued = null;
    },
    pending: () => queued !== null,
  };
}
