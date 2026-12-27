import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
  /**
   * True while data is on screen but a fresher load is still running
   * (instant cached paint revalidating, or a plain reload). Screens
   * keep the data visible and may show a quiet refreshing note
   * instead of replacing it with a skeleton.
   */
  refreshing: boolean;
  /**
   * True while the shown data came from the instant cached paint and
   * the server has not confirmed it yet. The banner's stale note
   * covers the wording; this lets a screen dim actions that must
   * wait for confirmed data.
   */
  instant: boolean;
};

export function depsChanged(previous: readonly unknown[], next: readonly unknown[]): boolean {
  return previous.length !== next.length || previous.some((dep, index) => dep !== next[index]);
}

/**
 * Minimal loader with stale-response protection; screens render full
 * states. The loader receives `emit`: pass it (composed as needed)
 * as the api layer's `onCached` and a valid cached copy paints
 * instantly while the network load revalidates. If that load then
 * fails, the unconfirmed paint is withdrawn — a server refusal is
 * never masked by cache — while a plain reload error keeps the last
 * confirmed data, as before.
 */
export function useAsync<T>(
  load: (emit: (data: NoInfer<T>) => void) => Promise<T>,
  deps: readonly unknown[],
): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [instant, setInstant] = useState(false);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  // The deps the current data/loading/error belong to. Compared
  // during RENDER (pentest5): clearing in the effect left one painted
  // frame showing the previous identity's data under the new one
  // (org/user switch flash). Deriving the cleared view synchronously
  // means no frame ever paints stale data; the effect below only
  // starts the load and commits the bookkeeping.
  const [committedDeps, setCommittedDeps] = useState<readonly unknown[]>(deps);
  const staleIdentity = depsChanged(committedDeps, deps);

  useEffect(() => {
    let alive = true;
    let emitted = false;
    // When the identity of the data changes (e.g. organization switch),
    // the previous data is cleared instead of being shown under the
    // new identity while loading. A plain reload keeps it.
    if (depsChanged(committedDeps, deps)) {
      setCommittedDeps(deps);
      setData(null);
      setInstant(false);
    }
    setLoading(true);
    setError(false);
    const emit = (value: T) => {
      if (!alive) return;
      emitted = true;
      setData(value);
      setInstant(true);
    };
    loadRef
      .current(emit)
      .then((value) => {
        if (alive) {
          setData(value);
          setInstant(false);
        }
      })
      .catch(() => {
        if (!alive) return;
        // Withdraw only the unconfirmed instant paint; confirmed
        // data from an earlier load survives a reload error.
        if (emitted) {
          setData(null);
          setInstant(false);
        }
        setError(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  if (staleIdentity) {
    return { data: null, loading: true, error: false, reload, refreshing: false, instant: false };
  }
  return { data, loading, error, reload, refreshing: loading && data !== null, instant };
}
