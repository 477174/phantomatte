// Shared IndexedDB handle. One DB, two stores:
//   - "runs":    capped artifact ring written by IndexedDbSink
//   - "session": single snapshot of the CURRENT pipeline run (survives reload)
// Typed arrays inside RasterImage survive structured clone, so snapshots keep
// their images without base64/Array conversion.

export const DB_NAME = "phantomatte";
// v3: RUNS_STORE switched to OUT-OF-LINE keys (per-artifact rows keyed
// `${runId}::${name}` + `idx::${runId}`), replacing the old in-line keyPath that
// stored every image of a run in one growing record (an OOM vector).
export const DB_VERSION = 3;
export const RUNS_STORE = "runs";
export const SESSION_STORE = "session";

// A SINGLE shared connection, cached. Two hard-won rules encoded here:
//  1. `onversionchange` -> close(): if ANOTHER tab/page (e.g. the freshly
//     reloaded page) needs a version upgrade, THIS connection must close so the
//     upgrade isn't blocked. Without it, a reload mid-run hangs forever on the
//     blocked upgrade and the app is stuck loading (the reported "I/O stuck").
//  2. `onblocked` on open(): if we are the upgrader and a stale connection is
//     still open, don't wait silently — reject so the caller can recover instead
//     of hanging.
let cached: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (cached) return cached;
  cached = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // recreate RUNS_STORE without a keyPath so we can use out-of-line keys
      if (db.objectStoreNames.contains(RUNS_STORE)) db.deleteObjectStore(RUNS_STORE);
      db.createObjectStore(RUNS_STORE);
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // yield to a newer version needed elsewhere so we never block its upgrade
      db.onversionchange = () => { db.close(); cached = null; };
      // if the connection is force-closed (e.g. by the browser), drop the cache
      db.onclose = () => { cached = null; };
      resolve(db);
    };
    req.onerror = () => { cached = null; reject(req.error); };
    req.onblocked = () => { cached = null; reject(new Error("IndexedDB open blocked by an older connection")); };
  });
  return cached;
}

export function txStore<T>(
  db: IDBDatabase,
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
