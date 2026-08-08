// ArtifactSinkPort -> IndexedDB, with a capped ring of runs (GAP-3 quota).
// One store keyed by runId; each run accumulates json + image artifacts.

import type { RasterImage } from "@/domain/models.ts";
import type { ArtifactSinkPort } from "@/application/ports.ts";

const DB = "phantomatte";
const STORE = "runs";

interface RunRecord {
  runId: string;
  createdAt: number;
  json: Record<string, unknown>;
  images: Record<string, { width: number; height: number; channels: number; data: number[] }>;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "runId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IndexedDbSink implements ArtifactSinkPort {
  private record: RunRecord;
  constructor(runId: string, private readonly cap = 20) {
    this.record = { runId, createdAt: Date.now(), json: {}, images: {} };
  }

  async recordJson(key: string, payload: unknown): Promise<void> {
    this.record.json[key] = payload as Record<string, unknown>;
    await this.flush();
  }

  async recordImage(key: string, image: RasterImage): Promise<void> {
    this.record.images[key] = {
      width: image.width, height: image.height, channels: image.channels, data: Array.from(image.data),
    };
    await this.flush();
  }

  private async flush(): Promise<void> {
    const db = await open();
    await tx(db, "readwrite", (s) => s.put(this.record));
    // eviction: keep newest `cap`
    const all = await tx<RunRecord[]>(db, "readonly", (s) => s.getAll() as IDBRequest<RunRecord[]>);
    if (all.length > this.cap) {
      const toDrop = all.sort((a, b) => a.createdAt - b.createdAt).slice(0, all.length - this.cap);
      for (const r of toDrop) await tx(db, "readwrite", (s) => s.delete(r.runId));
    }
    db.close();
  }
}

export async function listRuns(): Promise<Array<{ runId: string; createdAt: number }>> {
  const db = await open();
  const all = await tx<RunRecord[]>(db, "readonly", (s) => s.getAll() as IDBRequest<RunRecord[]>);
  db.close();
  return all.map((r) => ({ runId: r.runId, createdAt: r.createdAt })).sort((a, b) => b.createdAt - a.createdAt);
}
