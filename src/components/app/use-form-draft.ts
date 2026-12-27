import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyValueStore } from "@/lib/offline-core";
import { draftStoreFor } from "@/lib/offline";
import {
  createDraftAutosaver,
  deleteDraft,
  loadDraft,
  type DraftAutosaver,
  type DraftIdentity,
} from "@/lib/ux/drafts";

/**
 * Form-draft integration (UX wave 2026-12-27) over src/lib/ux/drafts:
 * autosave while typing, an announced restore banner on return, and
 * deletion only after a successful submit (or an explicit discard).
 *
 * Contract with the form:
 * - `value` is exactly the fields the form edits (no whole records,
 *   no credentials — the drafts module rejects those anyway).
 * - `dirty` says the value differs from the server/initial state.
 *   A clean form deletes its draft: reverting your typing by hand
 *   must not leave a stale copy to resurrect later.
 * - Restore is never silent: a found draft waits in the banner, and
 *   autosave is paused while it waits so fresh typing cannot destroy
 *   the copy the user has not decided about yet. Accepting hands the
 *   data to `onRestore`; the draft itself stays until submit success,
 *   so a crash right after accepting loses nothing.
 * - Identity is user+organization; the store is only handed out for
 *   the currently signed-in user (draftStoreFor), and sign-out purge
 *   removes drafts with the rest of the on-device data. Web draft
 *   values are not encrypted at rest (documented limit); the banner
 *   says plainly the draft lives on this device only.
 */

export type FormDraftOptions<T> = {
  identity: DraftIdentity | null;
  scope: string;
  value: T;
  dirty: boolean;
  validate: (data: unknown) => data is T;
  onRestore: (data: T) => void;
  /** Injectable for tests; defaults to the signed-in user's store. */
  store?: KeyValueStore | null;
  delayMs?: number;
};

export type FormDraft = {
  /** Age of the found draft awaiting a decision, or null. */
  restoreAgeMs: number | null;
  acceptRestore: () => void;
  discardRestore: () => void;
  /** When the last autosave landed on this device, or null. */
  savedAt: number | null;
  saveFailed: boolean;
  /** After a successful submit (or explicit discard): cancel + delete. */
  clearDraft: () => void;
};

export function useFormDraft<T>(options: FormDraftOptions<T>): FormDraft {
  const { identity, scope, value, dirty, validate, onRestore } = options;
  const store =
    options.store !== undefined ? options.store : identity ? draftStoreFor(identity.userId) : null;
  const userId = identity?.userId ?? "";
  const orgId = identity?.orgId ?? "";
  const key = userId && orgId && scope ? `${userId}|${orgId}|${scope}` : "";
  const serialized = JSON.stringify(value) ?? "";

  const [restore, setRestore] = useState<{ key: string; ageMs: number; data: T } | null>(null);
  const [checkedKey, setCheckedKey] = useState("");
  const [saved, setSaved] = useState<{ key: string; at: number } | null>(null);
  const [failedKey, setFailedKey] = useState("");
  const saverRef = useRef<{ key: string; saver: DraftAutosaver } | null>(null);
  const onRestoreRef = useRef(onRestore);
  const validateRef = useRef(validate);
  useEffect(() => {
    onRestoreRef.current = onRestore;
    validateRef.current = validate;
  });

  // Look for a saved draft once per identity+scope, after IndexedDB
  // hydration so a mirror-evicted draft still returns. Autosave stays
  // paused until this check lands (checkedKey), so typing in the
  // first moments cannot overwrite a draft nobody has seen yet.
  useEffect(() => {
    if (!key || !store) return;
    let cancelled = false;
    const check = () => {
      if (cancelled) return;
      const found = loadDraft<T>(store, { userId, orgId }, scope, {
        validate: (data): data is T => validateRef.current(data),
      });
      if (found.status === "found") {
        setRestore({ key, ageMs: found.ageMs, data: found.data });
      }
      setCheckedKey(key);
    };
    if (store.whenReady) void store.whenReady.then(check);
    else check();
    return () => {
      cancelled = true;
    };
    // identity/store are captured by key: a new user, org or scope is
    // a new key and re-runs the check; same-key re-renders must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const saverFor = useCallback((): DraftAutosaver | null => {
    if (!key || !store) return null;
    if (saverRef.current?.key !== key) {
      saverRef.current?.saver.flush();
      saverRef.current = {
        key,
        saver: createDraftAutosaver({
          store,
          identity: { userId, orgId },
          scope,
          ...(options.delayMs === undefined ? {} : { delayMs: options.delayMs }),
          onSaved: (result) => {
            setSaved({ key, at: result.savedAt });
            setFailedKey("");
          },
          onError: () => setFailedKey(key),
        }),
      };
    }
    return saverRef.current.saver;
    // options.delayMs is a mount-time constant for a given form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, userId, orgId, scope, store]);

  // Autosave the latest dirty value; a clean form deletes its draft.
  useEffect(() => {
    if (!key || (store && checkedKey !== key) || restore?.key === key) return;
    if (!dirty) {
      if (store) deleteDraft(store, { userId, orgId }, scope);
      return;
    }
    saverFor()?.schedule(JSON.parse(serialized) as T);
  }, [key, checkedKey, restore, dirty, serialized, userId, orgId, scope, store, saverFor]);

  // Flush on page hide / tab switch / unmount: the last keystrokes
  // before a dead battery are exactly what the draft exists for.
  useEffect(() => {
    const flush = () => saverRef.current?.saver.flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  const clearDraft = useCallback(() => {
    if (saverRef.current?.key === key) saverRef.current.saver.cancel();
    if (store && scope) deleteDraft(store, { userId, orgId }, scope);
    setRestore(null);
    setSaved(null);
    setFailedKey("");
  }, [key, userId, orgId, scope, store]);

  return {
    restoreAgeMs: restore?.key === key ? restore.ageMs : null,
    acceptRestore: () => {
      if (restore?.key !== key) return;
      const data = restore.data;
      setRestore(null);
      onRestoreRef.current(data);
    },
    discardRestore: () => {
      if (store && scope) deleteDraft(store, { userId, orgId }, scope);
      setRestore(null);
    },
    savedAt: saved?.key === key ? saved.at : null,
    saveFailed: failedKey === key && key !== "",
    clearDraft,
  };
}
