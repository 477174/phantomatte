// Regression guard for the reported bug: session-restore image decoding must run
// OFF the main thread so the loading dialog + Cancel stay responsive. These are
// source-shape assertions (they don't import DOM) that fail if the code ever
// regresses to synchronous main-thread decoding during hydrate.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("hydration decode stays off the main thread", () => {
  it("the decode worker uses OffscreenCanvas + createImageBitmap", () => {
    const w = read("src/workers/decode.worker.ts");
    expect(w).toMatch(/OffscreenCanvas/);
    expect(w).toMatch(/createImageBitmap/);
    // transfers the pixel buffer back (zero-copy)
    expect(w).toMatch(/\bbuffer\b/);
    expect(w).toMatch(/transfer/);
  });

  it("the decode worker returns a DISPLAY-sized ImageBitmap (so the main thread only blits)", () => {
    const w = read("src/workers/decode.worker.ts");
    // produces a downscaled bitmap off-thread and transfers it back
    expect(w).toMatch(/resizeWidth/);
    expect(w).toMatch(/bitmap/);
    expect(w).toMatch(/\[\s*buffer\s*,\s*bitmap\s*\]/);
  });

  it("drawRaster blits a registered display bitmap instead of full-res putImageData", () => {
    const raster = read("src/ui/lib/raster.ts");
    expect(raster).toMatch(/registerDisplayBitmap/);
    // the display fast-path (displayBitmaps.get -> drawImage) lives INSIDE
    // drawRaster, before its own downscale/putImageData fallback.
    const draw = raster.slice(raster.indexOf("export function drawRaster"));
    const idxBitmap = draw.indexOf("displayBitmaps.get");
    const idxPut = draw.indexOf("putImageData");
    expect(idxBitmap).toBeGreaterThanOrEqual(0);
    expect(idxBitmap).toBeLessThan(idxPut);
  });

  it("the store registers the worker's display bitmap during restore", () => {
    const store = read("src/ui/store.ts");
    expect(store).toMatch(/registerDisplayBitmap/);
  });

  it("the store hydrate loop decodes via the injected decoder, not codec.decode", () => {
    const store = read("src/ui/store.ts");
    // hydrate must go through decoder.decodeBlob (worker-backed), not the
    // synchronous CanvasCodec.decode that blocked the main thread.
    expect(store).toMatch(/decoder\.decodeBlob/);
    // the old synchronous chain must be gone
    expect(store).not.toMatch(/decodeChain/);
    // decoder is injectable (so composition wires the real worker)
    expect(store).toMatch(/setDecoderFactory/);
    // hydration exposes progress + cancel
    expect(store).toMatch(/cancelHydration/);
    expect(store).toMatch(/hydration:\s*\{/);
  });

  it("composition wires a real module Web Worker for decoding", () => {
    const main = read("src/main.tsx");
    expect(main).toMatch(/setDecoderFactory/);
    expect(main).toMatch(/decode\.worker\.ts/);
    expect(main).toMatch(/WorkerDecodeClient/);
  });
});
