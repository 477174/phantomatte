import { describe, it, expect } from "vitest";
import { IndexedDbSink, listRuns } from "@/adapters/outbound/indexedDbSink.ts";
import { MemorySink } from "@/testing/fakes.ts";
import type { RasterImage } from "@/domain/models.ts";

const img: RasterImage = { width: 1, height: 1, channels: 4, data: new Uint8Array([1, 2, 3, 4]) };

describe("ArtifactSink implementations", () => {
  it("MemorySink records json + image keys", async () => {
    const s = new MemorySink();
    await s.recordJson("classification", { a: 1 });
    await s.recordImage("recolor.green", img);
    expect(s.jsonCalls[0][0]).toBe("classification");
    expect(s.imageCalls).toContain("recolor.green");
  });

  it("IndexedDbSink persists a run (fake-indexeddb)", async () => {
    const s = new IndexedDbSink("run-1", 20);
    await s.recordJson("classification", { color: "azul" });
    await s.recordImage("rgba", img);
    const runs = await listRuns();
    expect(runs.some((r) => r.runId === "run-1")).toBe(true);
  });

  it("stores image data as a TYPED ARRAY (never Array.from) — the freeze root cause", async () => {
    // Proven in real Chrome: Array.from(image.data) on a 2048px image blocks the
    // main thread ~1300ms (4096px ~5100ms). recordImage must store the typed
    // array by structured clone, NOT a materialized number[].
    const big: RasterImage = { width: 4, height: 2, channels: 4, data: new Uint8Array(4 * 2 * 4).fill(7) };
    const s = new IndexedDbSink("typed-run", 20);
    await s.recordImage("rgba", big);
    // read the raw row straight from IDB and assert it's a typed array, not Array
    const { openDb, txStore, RUNS_STORE } = await import("@/adapters/outbound/idb.ts");
    const db = await openDb();
    const row = await txStore<{ data: unknown }>(db, RUNS_STORE, "readonly", (st) => st.get("typed-run::rgba") as IDBRequest<{ data: unknown }>);
    expect(ArrayBuffer.isView(row.data)).toBe(true); // Uint8Array, cloned by ref
    expect(Array.isArray(row.data)).toBe(false);     // NOT the old number[] path
    expect((row.data as Uint8Array).length).toBe(big.data.length);
  });

  it("IndexedDbSink evicts beyond the cap (GAP-3)", async () => {
    const cap = 3;
    for (let i = 0; i < 6; i++) {
      const s = new IndexedDbSink(`cap-run-${i}`, cap);
      await s.recordJson("k", { i });
    }
    const runs = (await listRuns()).filter((r) => r.runId.startsWith("cap-run-"));
    expect(runs.length).toBeLessThanOrEqual(cap);
  });
});
