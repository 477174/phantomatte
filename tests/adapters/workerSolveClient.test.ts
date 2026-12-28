import { describe, it, expect } from "vitest";
import { WorkerSolveClient } from "@/adapters/outbound/workerSolveClient.ts";
import { solve } from "@/domain/compositing.ts";
import { DeterministicEditor } from "@/testing/fakes.ts";
import { DEFAULT_COLOR_TARGETS } from "@/application/settings.ts";
import type { RasterImage } from "@/domain/models.ts";

async function bandsFor(h: number, w: number): Promise<Uint8Array[]> {
  const truth: RasterImage = { width: w, height: h, channels: 4, data: new Uint8Array(h * w * 4).fill(180) };
  const ed = new DeterministicEditor();
  const out: Uint8Array[] = [];
  for (const t of DEFAULT_COLOR_TARGETS) {
    const r = await ed.recolor(truth, { predominantColor: "x", target: t, isDesign: true });
    out.push(r.image.data);
  }
  return out;
}

describe("WorkerSolveClient", () => {
  it("falls back to inline solve when Worker is unavailable and matches domain.solve", async () => {
    const h = 8, w = 8;
    const bands = await bandsFor(h, w);
    const keys = DEFAULT_COLOR_TARGETS.map((t) => t.key);
    // jsdom has no Worker -> client uses inline path
    const client = new WorkerSolveClient(() => { throw new Error("no worker in jsdom"); });
    const got = await client.solve(bands.map((b) => b.slice()), w, h, keys);
    const expected = solve(bands.map((b) => b.slice()), h, w, keys);
    expect(got.alpha).toEqual(expected.alpha);
    expect(got.rgba8).toEqual(expected.rgba8);
  });

  it("reports progress monotonically via inline path", async () => {
    const bands = await bandsFor(8, 8);
    const keys = DEFAULT_COLOR_TARGETS.map((t) => t.key);
    const fractions: number[] = [];
    const client = new WorkerSolveClient(() => { throw new Error("no worker"); });
    await client.solve(bands, 8, 8, keys, (f) => fractions.push(f));
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
    expect(fractions[fractions.length - 1]).toBe(1);
  });
});
