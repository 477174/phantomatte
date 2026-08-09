// Shared IndexedDB handle. One DB, two stores:
//   - "runs":    capped artifact ring written by IndexedDbSink
//   - "session": single snapshot of the CURRENT pipeline run (survives reload)
// Typed arrays inside RasterImage survive structured clone, so snapshots keep
// their images without base64/Array conversion.

export const DB_NAME = "phantomatte";
export const DB_VERSION = 2;
export const RUNS_STORE = "runs";
export const SESSION_STORE = "session";

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RUNS_STORE)) db.createObjectStore(RUNS_STORE, { keyPath: "runId" });
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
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
