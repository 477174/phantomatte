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
