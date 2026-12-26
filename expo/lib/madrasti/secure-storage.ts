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
// Orphan generations (wave335 Expo-3): a kill between chunk writes and
// the pointer flip used to strand a whole generation under a random
// name nothing could enumerate (SecureStore has no key listing), so
// session material lingered forever and sign-out/wipe never removed
// it. Every generation is therefore recorded in `${key}.gens`
// (generation -> chunk count) BEFORE its first chunk is written, and
// every operation sweeps recorded generations that are not the live
// pointer's. A kill before the manifest write has written no chunks;
// a kill after it leaves a recorded, sweepable orphan.
// Operations on the same key are serialized, so a token refresh racing a
// sign-out cannot interleave chunk writes. The pre-pointer legacy
// layout (`${key}.n` + `${key}.<i>`, or a plain `${key}`) is no longer
// read at all: accepting it would resurrect a stale session remnant
// with no integrity check. Legacy keys are swept on read/write/remove
// so no session material lingers in the secure store.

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

  type GenerationManifest = Record<string, number>;

  async function readManifest(key: string): Promise<GenerationManifest> {
    try {
      const raw = await store.getItem(`${key}.gens`);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return {};
      const manifest: GenerationManifest = {};
      for (const [gen, chunks] of Object.entries(parsed)) {
        if (
          /^[a-z0-9]+$/.test(gen) &&
          Number.isInteger(chunks) &&
          (chunks as number) > 0 &&
          (chunks as number) <= 512
        ) {
          manifest[gen] = chunks as number;
        }
      }
      return manifest;
    } catch {
      return {};
    }
  }

  async function writeManifest(key: string, manifest: GenerationManifest): Promise<void> {
    if (Object.keys(manifest).length === 0) {
      await store.removeItem(`${key}.gens`);
      return;
    }
    await store.setItem(`${key}.gens`, JSON.stringify(manifest));
  }

  /**
   * Delete every recorded generation except `keepGen`, then persist
   * the pruned manifest. Best-effort: a failed chunk delete keeps its
   * manifest entry so the next operation retries the sweep.
   */
  async function sweepOrphans(key: string, keepGen: string | null): Promise<void> {
    const manifest = await readManifest(key);
    const remaining: GenerationManifest = {};
    for (const [gen, chunks] of Object.entries(manifest)) {
      if (gen === keepGen) {
        remaining[gen] = chunks;
        continue;
      }
      const results = await Promise.allSettled(
        Array.from({ length: chunks }, (_, i) => store.removeItem(`${key}.g${gen}.${i}`)),
      );
      if (results.some((r) => r.status === "rejected")) remaining[gen] = chunks;
    }
    if (JSON.stringify(remaining) !== JSON.stringify(manifest)) {
      await writeManifest(key, remaining).catch(() => undefined);
    }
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
    if (Number.isInteger(legacyCount) && legacyCount > 0 && legacyCount <= 64) {
      deletions.push(store.removeItem(`${key}.n`));
      for (let i = 0; i < legacyCount; i += 1) deletions.push(store.removeItem(`${key}.${i}`));
    }
    deletions.push(store.removeItem(key));
    deletions.push(store.removeItem(`${key}.n`));
    await Promise.allSettled(deletions);
  }

  /** Delete pre-pointer legacy remnants; never read them back. */
  async function sweepLegacy(key: string): Promise<void> {
    await sweep(key, null);
  }

  return {
    getItem: (key) =>
      serialized(key, async () => {
        const pointer = parsePointer(await store.getItem(`${key}.ptr`));
        if (!pointer) {
          await sweepOrphans(key, null);
          await sweepLegacy(key);
          return null;
        }
        // A previous process may have died mid-write: sweep its
        // recorded orphan generation, keep only the live one.
        await sweepOrphans(key, pointer.gen);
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
        // Record the generation BEFORE writing chunks (Expo-3): a kill
        // anywhere after this line leaves a sweepable orphan, never an
        // unenumerable one. The manifest also retains the live
        // generation so removeItem can sweep it after a restart.
        const manifest = await readManifest(key);
        if (previous) manifest[previous.gen] = previous.chunks;
        manifest[gen] = chunks;
        await writeManifest(key, manifest);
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
        await sweepOrphans(key, gen);
      }),
    removeItem: (key) =>
      serialized(key, async () => {
        const pointer = parsePointer(await store.getItem(`${key}.ptr`).catch(() => null));
        // Deleting the pointer commits the removal; chunks swept after
        // are unreachable even if the process dies mid-sweep.
        await store.removeItem(`${key}.ptr`);
        await sweep(key, pointer);
        // Every recorded generation goes, including orphans from a
        // killed write (Expo-3): sign-out leaves no session chunks.
        await sweepOrphans(key, null);
      }),
  };
}
