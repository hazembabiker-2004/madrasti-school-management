// Atomic chunked storage over a key-value store whose values are size
// limited (expo-secure-store rejects values over ~2 KB and a Supabase
// session is larger).
//
// The previous layout wrote the chunk count first and then overwrote the
// chunks in place: a crash, kill, or rejected write mid-update left a
// torn value mixing chunks of the old and new sessions, and reads
// silently concatenated missing chunks as empty strings. The auth layer
// then parsed garbage instead of cleanly signing out.
//
// This layout makes the single pointer key the commit point:
//   setItem    writes every chunk of a NEW generation first, then flips
//              `${key}.ptr` (generation, chunk count, length, checksum)
//              in one write. Before the flip the old value is intact;
//              after it the new value is already complete.
//   getItem    follows the pointer and verifies chunk presence, total
//              length, and checksum. Any mismatch returns null (signed
//              out) rather than a corrupt session.
//   removeItem deletes the pointer first (the commit), then sweeps the
//              chunks best-effort; orphaned chunks are unreachable.
// Operations on the same key are serialized, so a token refresh racing a
// sign-out cannot interleave chunk writes. Values written by the old
// layout (`${key}.n` + `${key}.<i>`, or a plain `${key}`) are still read
// once and replaced on the next write.

export type KeyValueStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  /**
   * Enumerate every key (AsyncStorage.getAllKeys). Optional: the offline
   * layer uses it so sign-out clearing and size caps see the real keys
   * even when a bookkeeping index is corrupt; without it, clearing falls
   * back to the indexes.
   */
  getAllKeys?: () => Promise<readonly string[]>;
};

const CHUNK = 1800;

type Pointer = { v: 2; gen: string; chunks: number; length: number; hash: string };

// FNV-1a: an integrity check against torn writes, not a security MAC —
// the store itself (Keychain/Keystore) is the confidentiality boundary.
function checksum(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function parsePointer(raw: string | null): Pointer | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Pointer>;
    if (
      parsed.v === 2 &&
      typeof parsed.gen === "string" &&
      /^[a-z0-9]+$/.test(parsed.gen) &&
      Number.isInteger(parsed.chunks) &&
      (parsed.chunks as number) > 0 &&
      Number.isInteger(parsed.length) &&
      typeof parsed.hash === "string"
    ) {
      return parsed as Pointer;
    }
  } catch {
    // Corrupt pointer: treated as no value, never as a partial session.
  }
  return null;
}

let generationCounter = 0;
function nextGeneration(): string {
  generationCounter += 1;
  return `${Date.now().toString(36)}${generationCounter.toString(36)}`;
}

export function createAtomicStorage(store: KeyValueStore): KeyValueStore {
  const queues = new Map<string, Promise<unknown>>();
  function serialized<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const next = previous.then(run, run);
    queues.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  async function sweep(key: string, pointer: Pointer | null): Promise<void> {
    // Best-effort garbage collection; failures only leave unreachable keys.
    const deletions: Promise<void>[] = [];
    if (pointer) {
      for (let i = 0; i < pointer.chunks; i += 1) {
        deletions.push(store.removeItem(`${key}.g${pointer.gen}.${i}`));
      }
    }
    const legacyCount = Number((await store.getItem(`${key}.n`).catch(() => null)) ?? "0");
    if (Number.isInteger(legacyCount) && legacyCount > 0) {
      deletions.push(store.removeItem(`${key}.n`));
      for (let i = 0; i < legacyCount; i += 1) deletions.push(store.removeItem(`${key}.${i}`));
    }
    deletions.push(store.removeItem(key));
    await Promise.allSettled(deletions);
  }

  async function readLegacy(key: string): Promise<string | null> {
    const count = Number((await store.getItem(`${key}.n`)) ?? "0");
    if (!Number.isInteger(count) || count <= 0) return store.getItem(key);
    let value = "";
    for (let i = 0; i < count; i += 1) {
      const chunk = await store.getItem(`${key}.${i}`);
      if (chunk === null) return null; // torn legacy write: sign out cleanly
      value += chunk;
    }
    return value || null;
  }

  return {
    getItem: (key) =>
      serialized(key, async () => {
        const pointer = parsePointer(await store.getItem(`${key}.ptr`));
        if (!pointer) return readLegacy(key);
        let value = "";
        for (let i = 0; i < pointer.chunks; i += 1) {
          const chunk = await store.getItem(`${key}.g${pointer.gen}.${i}`);
          if (chunk === null) return null;
          value += chunk;
        }
        if (value.length !== pointer.length || checksum(value) !== pointer.hash) return null;
        return value;
      }),
    setItem: (key, value) =>
      serialized(key, async () => {
        const previous = parsePointer(await store.getItem(`${key}.ptr`).catch(() => null));
        const gen = nextGeneration();
        const chunks = Math.max(1, Math.ceil(value.length / CHUNK));
        for (let i = 0; i < chunks; i += 1) {
          await store.setItem(`${key}.g${gen}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
        }
        const pointer: Pointer = {
          v: 2,
          gen,
          chunks,
          length: value.length,
          hash: checksum(value),
        };
        // The commit point: one small write flips old -> new atomically.
        await store.setItem(`${key}.ptr`, JSON.stringify(pointer));
        await sweep(key, previous);
      }),
    removeItem: (key) =>
      serialized(key, async () => {
        const pointer = parsePointer(await store.getItem(`${key}.ptr`).catch(() => null));
        // Deleting the pointer commits the removal; chunks swept after
        // are unreachable even if the process dies mid-sweep.
        await store.removeItem(`${key}.ptr`);
        await sweep(key, pointer);
      }),
  };
}
