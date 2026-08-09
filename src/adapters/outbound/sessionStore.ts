// Persistence for the CURRENT pipeline session (survives page reload). Split
// into TWO records so we never structured-clone big image buffers on the hot
// path:
//   - "meta": the run state with ALL image buffers stripped. Written on every
//     milestone — tiny, so it can't block the main thread.
//   - "img:<name>": each session image, stored ONCE as a PNG Blob. Blobs clone
//     by reference in IndexedDB, so writing/reading them is O(1) on the main
//     thread. They are decoded lazily/async on reload, AFTER the image-free meta
//     has already painted, so hydrate never blocks on megabyte buffers.

import { openDb, txStore, SESSION_STORE } from "./idb.ts";

// ---- coalescing write queue (per key: latest-wins, one IDB tx at a time) -----

const CLEAR = Symbol("clear");
const pending = new Map<string, unknown | typeof CLEAR>();
const loops = new Map<string, Promise<void>>();

async function runLoop(key: string): Promise<void> {
  while (pending.has(key)) {
    const task = pending.get(key)!;
    pending.delete(key);
    try {
      const db = await openDb();
      if (task === CLEAR) {
        await txStore(db, SESSION_STORE, "readwrite", (s) => s.delete(key));
      } else {
        await txStore(db, SESSION_STORE, "readwrite", (s) => s.put(task, key));
      }
      // NOTE: never db.close() — the connection is shared/cached and closing it
      // would break the next transaction (and orphan the versionchange handler).
    } catch {
      // best-effort: a failed persist must never break the live run
    }
  }
  loops.delete(key);
}

function enqueue(key: string, task: unknown | typeof CLEAR): Promise<void> {
  pending.set(key, task);
  if (!loops.has(key)) loops.set(key, runLoop(key));
  return loops.get(key)!;
}

async function read<T>(key: string): Promise<T | null> {
  const l = loops.get(key);
  if (l) await l; // let any queued write/clear for this key land first
  try {
    const db = await openDb();
    const v = await txStore<T | undefined>(db, SESSION_STORE, "readonly", (s) => s.get(key) as IDBRequest<T | undefined>);
    return v ?? null;
  } catch {
    return null;
  }
}

// ---- public API --------------------------------------------------------------

const META = "meta";
const imgKey = (name: string) => `img:${name}`;

// every image key the store may write (kept in sync with store.ts). clearSession
// enqueues a CLEAR for each SYNCHRONOUSLY so a reset can't race a later write.
const KNOWN_IMAGE_NAMES = ["input", "prewhiten", "result.rgba", "result.alpha"];
const VARIANT_KEYS = ["light_gray", "dark_gray", "green", "pink"];

// image-free run meta — tiny, written on every milestone
export function saveSessionMeta<T>(record: T): Promise<void> {
  return enqueue(META, record);
}
export function loadSessionMeta<T>(): Promise<T | null> {
  return read<T>(META);
}

// each image is stored ONCE as a PNG Blob. Blobs clone by reference, so neither
// the write nor the reload read blocks the main thread on megabyte buffers.
export function saveSessionImage(name: string, blob: Blob): Promise<void> {
  return enqueue(imgKey(name), blob);
}
export function loadSessionImage(name: string): Promise<Blob | null> {
  return read<Blob>(imgKey(name));
}

// Clear the whole session (meta + every image blob). Enqueues a CLEAR per key
// SYNCHRONOUSLY (through each per-key queue, never a global pending.clear()), so
// a write enqueued for the NEXT run after this clear still wins by latest-wins
// ordering — and a reset can't race a completing write's snapshot.
export function clearSession(): Promise<void> {
  const keys = new Set<string>([META]);
  for (const n of KNOWN_IMAGE_NAMES) keys.add(imgKey(n));
  for (const k of VARIANT_KEYS) keys.add(imgKey(`variant.${k}`));
  for (const k of pending.keys()) keys.add(k); // any in-flight not covered above
  return Promise.all([...keys].map((k) => enqueue(k, CLEAR))).then(() => undefined);
}
