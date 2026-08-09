// ArtifactSinkPort -> IndexedDB, with a capped ring of runs (GAP-3 quota).
// One store keyed by runId; each run accumulates json + image artifacts.

import type { RasterImage } from "@/domain/models.ts";
import type { ArtifactSinkPort } from "@/application/ports.ts";
import { openDb, txStore, RUNS_STORE } from "./idb.ts";

interface RunRecord {
  runId: string;
  createdAt: number;
  json: Record<string, unknown>;
  // Typed arrays survive IndexedDB structured clone natively — store them as-is.
  // (Converting to number[] via Array.from cloned millions of elements per image
  // and blocked the main thread.)
  images: Record<string, { width: number; height: number; channels: number; data: Uint8Array }>;
}

const open = openDb;
const tx = <T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
  txStore<T>(db, RUNS_STORE, mode, fn);

export class IndexedDbSink implements ArtifactSinkPort {
  private record: RunRecord;
  private evicted = false;
  constructor(runId: string, private readonly cap = 20) {
    this.record = { runId, createdAt: Date.now(), json: {}, images: {} };
  }

  async recordJson(key: string, payload: unknown): Promise<void> {
    this.record.json[key] = payload as Record<string, unknown>;
    await this.flush();
  }

  async recordImage(key: string, image: RasterImage): Promise<void> {
    this.record.images[key] = {
      width: image.width, height: image.height, channels: image.channels, data: image.data,
    };
    await this.flush();
  }

  private async flush(): Promise<void> {
    const db = await open();
    await tx(db, "readwrite", (s) => s.put(this.record));
    // Eviction runs ONCE per run (run count only grows by 1 per run), not on
    // every artifact write — doing getAll() ~15x/run deserialized every stored
    // run's image arrays and froze the app. Read metadata only, drop oldest.
    if (!this.evicted) {
      this.evicted = true;
      const all = await tx<RunRecord[]>(db, "readonly", (s) => s.getAll() as IDBRequest<RunRecord[]>);
      if (all.length > this.cap) {
        const drop = all.sort((a, b) => a.createdAt - b.createdAt).slice(0, all.length - this.cap);
        for (const r of drop) await tx(db, "readwrite", (s) => s.delete(r.runId));
      }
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

