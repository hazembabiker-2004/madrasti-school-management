// Comfort preferences provider: loads the saved choices once, applies
// changes immediately, and persists them to device-local secure
// storage (local-prefs.ts). The context default is the safe defaults
// with no-op updates, so any screen rendered without the provider
// (tests, previews) still works exactly as before this feature.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  COMFORT_STORAGE_KEY,
  DEFAULT_COMFORT_PREFERENCES,
  effectiveComfort,
  normalizeComfortPreferences,
  parseComfortPreferences,
  serializeComfortPreferences,
  type ComfortPreferences,
  type EffectiveComfort,
} from "./comfort";
import { readLocalPref, writeLocalPref } from "./local-prefs";

export type ComfortState = {
  preferences: ComfortPreferences;
  effective: EffectiveComfort;
  /** True once the saved choices have been read (or failed to read). */
  loaded: boolean;
  /**
   * Apply a change now and persist it. Resolves true when storage
   * accepted the write; false means "applied for this session, not
   * saved" and the settings UI says so plainly.
   */
  update: (change: Partial<ComfortPreferences>) => Promise<boolean>;
};

const DEFAULT_STATE: ComfortState = {
  preferences: { ...DEFAULT_COMFORT_PREFERENCES },
  effective: effectiveComfort(DEFAULT_COMFORT_PREFERENCES),
  loaded: false,
  update: async () => false,
};

const ComfortContext = createContext<ComfortState>(DEFAULT_STATE);

export function ComfortProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<ComfortPreferences>({
    ...DEFAULT_COMFORT_PREFERENCES,
  });
  const [loaded, setLoaded] = useState(false);
  // A change made before the saved value lands must win over it:
  // the person's tap now is newer than whatever storage held.
  const touched = useRef(false);
  // Latest value + a serialized write chain: rapid chip taps can
  // never compute from a stale render or land in storage out of
  // order and resurrect an earlier choice.
  const preferencesRef = useRef(preferences);
  const writeChain = useRef<Promise<boolean>>(Promise.resolve(true));

  useEffect(() => {
    let cancelled = false;
    void readLocalPref(COMFORT_STORAGE_KEY).then((raw) => {
      if (cancelled) return;
      if (!touched.current) {
        const parsed = parseComfortPreferences(raw);
        preferencesRef.current = parsed;
        setPreferences(parsed);
      }
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback(async (change: Partial<ComfortPreferences>): Promise<boolean> => {
    touched.current = true;
    const next = normalizeComfortPreferences({ ...preferencesRef.current, ...change });
    preferencesRef.current = next;
    setPreferences(next);
    const write = writeChain.current.then(() =>
      writeLocalPref(COMFORT_STORAGE_KEY, serializeComfortPreferences(next)),
    );
    writeChain.current = write;
    return write;
  }, []);

  const value = useMemo<ComfortState>(
    () => ({ preferences, effective: effectiveComfort(preferences), loaded, update }),
    [preferences, loaded, update],
  );

  return <ComfortContext.Provider value={value}>{children}</ComfortContext.Provider>;
}

export function useComfort(): ComfortState {
  return useContext(ComfortContext);
}
