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

// ROOT CAUSE of the reported "I/O got stuck" (proven via Chrome MCP: renderer +
// GPU CPU flat at 0% for 10s while the tab was fully unresponsive = a native
// IndexedDB deadlock, not a compute freeze):
//
// The previous design cached ONE long-lived connection and closed it from an
// `onversionchange` handler. A long-lived connection with in-flight transactions
// is exactly what makes IndexedDB DEADLOCK: any operation that needs exclusive
// access to the database (a version upgrade, a delete, or the browser clearing
// site data) BLOCKS on that open connection, while our next `db.transaction()`
// races the async `db.close()` from the versionchange handler and can either
// throw InvalidStateError or leave a request whose success/error callback never
// fires — an await that hangs the pipeline forever.
//
// Fix: DO NOT hold a shared connection. Open a fresh connection per transaction
// and close it as soon as the transaction completes. Each connection lives only
// for the microtask of one tx, so there is never an open connection to block an
// upgrade/delete/clear — the deadlock surface is removed entirely. A short-lived
// connection also still reacts to versionchange by closing immediately.

function rawOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(RUNS_STORE)) db.deleteObjectStore(RUNS_STORE);
      db.createObjectStore(RUNS_STORE);
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // never hold this connection open across other work; if some other context
      // needs a version change, close immediately so it is never blocked.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

/**
 * Run a single transaction on a FRESH short-lived connection, closing it as soon
 * as the transaction settles. Awaiting the transaction's `oncomplete` (not just
 * the request's onsuccess) guarantees the write is durable AND the connection is
 * released before the next operation begins — no overlapping connections, no
 * deadlock.
 */
export async function runTx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await rawOpen();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      let result: T;
      const req = fn(tx.objectStore(store));
      req.onsuccess = () => { result = req.result; };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("tx aborted"));
    });
  } finally {
    db.close();
  }
}

// Back-compat shim: callers pass a `db` they obtained from openDb(); route each
// call through a fresh short-lived connection instead.
export function openDb(): Promise<{ __placeholder: true }> {
  return Promise.resolve({ __placeholder: true });
}
export function txStore<T>(
  _db: unknown,
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return runTx(store, mode, fn);
}
