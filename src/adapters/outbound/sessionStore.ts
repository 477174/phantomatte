// Persistence for the CURRENT pipeline session (survives page reload). Stores a
// single snapshot under a fixed key; RasterImages (typed arrays) survive
// structured clone, so no encoding needed. Frozen levers are saved alongside the
// run so a reload restores exactly what the pipeline is using.

import { openDb, txStore, SESSION_STORE } from "./idb.ts";

const KEY = "current";

export async function saveSession<T>(snapshot: T): Promise<void> {
  try {
    const db = await openDb();
    await txStore(db, SESSION_STORE, "readwrite", (s) => s.put(snapshot, KEY));
    db.close();
  } catch {
    // best-effort: a failed persist must never break the live run
  }
}

export async function loadSession<T>(): Promise<T | null> {
  try {
    const db = await openDb();
    const v = await txStore<T | undefined>(db, SESSION_STORE, "readonly", (s) => s.get(KEY) as IDBRequest<T | undefined>);
    db.close();
    return v ?? null;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    const db = await openDb();
    await txStore(db, SESSION_STORE, "readwrite", (s) => s.delete(KEY));
    db.close();
  } catch {
    // ignore
  }
}
