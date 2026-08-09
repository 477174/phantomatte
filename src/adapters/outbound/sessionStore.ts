// Persistence for the CURRENT pipeline session (survives page reload). Stores a
// single snapshot under a fixed key; RasterImages (typed arrays) survive
// structured clone, so no encoding needed. Frozen levers are saved alongside the
// run so a reload restores exactly what the pipeline is using.

import { openDb, txStore, SESSION_STORE } from "./idb.ts";

const KEY = "current";

// Coalesce writes: keep only the LATEST pending snapshot and run at most one IDB
// transaction at a time. Bursts of milestone saves collapse to a single write,
// so persistence can never queue up and block the main thread / I/O.
const CLEAR = Symbol("clear");
let pending: unknown | typeof CLEAR | undefined;
let loop: Promise<void> | null = null;

async function runLoop(): Promise<void> {
  while (pending !== undefined) {
    const task = pending;
    pending = undefined;
    try {
      const db = await openDb();
      if (task === CLEAR) {
        await txStore(db, SESSION_STORE, "readwrite", (s) => s.delete(KEY));
      } else {
        await txStore(db, SESSION_STORE, "readwrite", (s) => s.put(task, KEY));
      }
      db.close();
    } catch {
      // best-effort: a failed persist must never break the live run
    }
  }
  loop = null;
}

/** Queue a write/clear, collapsing bursts to the latest task; one IDB tx at a
 * time. Returns a promise that resolves when the queue (incl. this task) drains. */
function enqueue(task: unknown | typeof CLEAR): Promise<void> {
  pending = task;
  if (!loop) loop = runLoop();
  return loop;
}

export function saveSession<T>(snapshot: T): Promise<void> {
  return enqueue(snapshot);
}

export async function loadSession<T>(): Promise<T | null> {
  if (loop) await loop; // ensure any queued write/clear has landed before reading
  try {
    const db = await openDb();
    const v = await txStore<T | undefined>(db, SESSION_STORE, "readonly", (s) => s.get(KEY) as IDBRequest<T | undefined>);
    db.close();
    return v ?? null;
  } catch {
    return null;
  }
}

export function clearSession(): Promise<void> {
  // ordered through the same queue so a pending save can't land after a clear
  return enqueue(CLEAR);
}
