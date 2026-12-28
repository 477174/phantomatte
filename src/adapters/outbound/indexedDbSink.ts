// ArtifactSinkPort -> IndexedDB. Each artifact is its OWN row keyed
// `${runId}::${name}`, plus one tiny index row per run (`idx::${runId}`) holding
// only metadata (createdAt + artifact names). This avoids the old design's
// failure mode: it kept every image for a run in ONE growing in-memory record
// and re-put the whole thing on every write (O(n²) work + O(n) peak memory),
// and getAll() deserialized EVERY run's images at once — an OOM vector on large
// images. Now writes are incremental and eviction/listing read only index rows.

import type { RasterImage } from "@/domain/models.ts";
import type { ArtifactSinkPort } from "@/application/ports.ts";
import { runTx, RUNS_STORE } from "./idb.ts";

interface IndexRow {
  kind: "index";
  runId: string;
  createdAt: number;
  json: string[];
  images: string[];
}
interface JsonRow { kind: "json"; payload: unknown }
interface ImageRow { kind: "image"; width: number; height: number; channels: number; data: Uint8Array }

const idxKey = (runId: string) => `idx::${runId}`;
const artKey = (runId: string, name: string) => `${runId}::${name}`;

// each call is its own short-lived connection+transaction (see idb.ts runTx)
const tx = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
  runTx<T>(RUNS_STORE, mode, fn);

export class IndexedDbSink implements ArtifactSinkPort {
  private index: IndexRow;
  private evicted = false;
  constructor(private readonly runId: string, private readonly cap = 20) {
    this.index = { kind: "index", runId, createdAt: Date.now(), json: [], images: [] };
  }

  async recordJson(key: string, payload: unknown): Promise<void> {
    await tx("readwrite", (s) => s.put({ kind: "json", payload } as JsonRow, artKey(this.runId, key)));
    if (!this.index.json.includes(key)) this.index.json.push(key);
    await tx("readwrite", (s) => s.put(this.index, idxKey(this.runId)));
    await this.evictOnce();
  }

  async recordImage(key: string, image: RasterImage): Promise<void> {
    // Write ONLY this image as its own row; never re-serialize prior artifacts.
    const row: ImageRow = { kind: "image", width: image.width, height: image.height, channels: image.channels, data: image.data };
    await tx("readwrite", (s) => s.put(row, artKey(this.runId, key)));
    if (!this.index.images.includes(key)) this.index.images.push(key);
    await tx("readwrite", (s) => s.put(this.index, idxKey(this.runId)));
    await this.evictOnce();
  }

  /** Once per run: drop the oldest runs beyond `cap`. Reads only index rows
   * (getAllKeys + small metadata), never image buffers. */
  private async evictOnce(): Promise<void> {
    if (this.evicted) return;
    this.evicted = true;
    const keys = (await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>)).map(String);
    const idxKeys = keys.filter((k) => k.startsWith("idx::"));
    if (idxKeys.length <= this.cap) return;
    const rows: IndexRow[] = [];
    for (const k of idxKeys) {
      const r = await tx<IndexRow | undefined>("readonly", (s) => s.get(k) as IDBRequest<IndexRow | undefined>);
      if (r) rows.push(r);
    }
    const drop = rows.sort((a, b) => a.createdAt - b.createdAt).slice(0, rows.length - this.cap);
    for (const r of drop) {
      await tx("readwrite", (s) => s.delete(idxKey(r.runId)));
      for (const name of [...r.json, ...r.images]) await tx("readwrite", (s) => s.delete(artKey(r.runId, name)));
    }
  }
}

export async function listRuns(): Promise<Array<{ runId: string; createdAt: number }>> {
  const keys = (await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>)).map(String);
  const out: Array<{ runId: string; createdAt: number }> = [];
  for (const k of keys.filter((x) => x.startsWith("idx::"))) {
    const r = await tx<IndexRow | undefined>("readonly", (s) => s.get(k) as IDBRequest<IndexRow | undefined>);
    if (r) out.push({ runId: r.runId, createdAt: r.createdAt });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
