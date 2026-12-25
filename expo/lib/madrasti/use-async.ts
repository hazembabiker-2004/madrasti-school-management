import { useCallback, useEffect, useRef, useState } from "react";

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
};

/** Minimal loader with stale-response protection; screens render full states. */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const depsRef = useRef(deps);

  useEffect(() => {
    let alive = true;
    // When the identity of the data changes (e.g. organization switch),
    // the previous data is cleared immediately instead of being shown
    // under the new identity while loading. A plain reload keeps it.
    const depsChanged =
      depsRef.current.length !== deps.length ||
      depsRef.current.some((dep, index) => dep !== deps[index]);
    depsRef.current = deps;
    if (depsChanged) setData(null);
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
  return { data, loading, error, reload };
}
