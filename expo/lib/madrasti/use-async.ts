import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
};

export function depsChanged(previous: readonly unknown[], next: readonly unknown[]): boolean {
  return previous.length !== next.length || previous.some((dep, index) => dep !== next[index]);
}

/** Minimal loader with stale-response protection; screens render full states. */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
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
    // When the identity of the data changes (e.g. organization switch),
    // the previous data is cleared instead of being shown under the
    // new identity while loading. A plain reload keeps it.
    if (depsChanged(committedDeps, deps)) {
      setCommittedDeps(deps);
      setData(null);
    }
    setLoading(true);
    setError(false);
    loadRef
      .current()
      .then((value) => {
        if (alive) setData(value);
      })
      .catch(() => {
        if (alive) setError(true);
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
  if (staleIdentity) return { data: null, loading: true, error: false, reload };
  return { data, loading, error, reload };
}
