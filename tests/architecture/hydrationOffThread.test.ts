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
  it("the decode worker decodes off-thread via createImageBitmap", () => {
    const w = read("src/workers/decode.worker.ts");
    expect(w).toMatch(/createImageBitmap/);
    expect(w).toMatch(/transfer/);
  });

  it("the decode worker returns ONLY a DISPLAY-sized bitmap + dims — NOT full-res RGBA", () => {
    const w = read("src/workers/decode.worker.ts");
    // produces a downscaled bitmap off-thread and transfers it back
    expect(w).toMatch(/resizeWidth/);
    expect(w).toMatch(/\[\s*bitmap\s*\]/);
    // the ~500MB-heap regression: the worker must NOT read/return full-res pixels
    expect(w).not.toMatch(/getImageData/);
    expect(w).not.toMatch(/\bbuffer\b/);
  });

  it("restored images retain no full-res pixels: store uses a placeholder + lazy download blob", () => {
    const store = read("src/ui/store.ts");
    // hydrate builds a lightweight placeholder (empty pixels) and registers a
    // lazy full-res blob provider for downloads — never retaining RGBA.
    expect(store).toMatch(/placeholderRaster/);
    expect(store).toMatch(/registerDownloadBlob/);
    expect(store).toMatch(/EMPTY_PIXELS/);
  });

  it("downloads pull the full-res blob on demand (no in-memory decode of restored images)", () => {
    const raster = read("src/ui/lib/raster.ts");
    expect(raster).toMatch(/registerDownloadBlob/);
    // rasterToUrl prefers the registered blob provider before any canvas encode
    const fn = raster.slice(raster.indexOf("export async function rasterToUrl"));
    const idxProvider = fn.indexOf("downloadBlobProviders.get");
    const idxCanvas = fn.indexOf("createElement");
    expect(idxProvider).toBeGreaterThanOrEqual(0);
    expect(idxProvider).toBeLessThan(idxCanvas);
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

  // ---- Regression: the RESUME-after-restore "zero elements" crash ----
  // A restored image has EMPTY pixels; the pipeline ENCODES its source image, and
  // `new ImageData(emptyData, w, h)` throws. The runner MUST materialize the input
  // (and reused artifacts) back to full-res from their persisted blob BEFORE
  // handing them to the use case.
  it("the store exposes materializeRaster that decodes an empty placeholder from its blob", () => {
    const store = read("src/ui/store.ts");
    expect(store).toMatch(/export async function materializeRaster/);
    // only materializes empty placeholders (live images pass through)
    expect(store).toMatch(/img\.data\.length > 0/);
    // decodes via the codec from the registered download blob provider
    expect(store).toMatch(/getDownloadBlobProvider/);
    expect(store).toMatch(/codec\.decode/);
  });

  it("the runner materializes the input AND reused artifacts before execute", () => {
    const runner = read("src/ui/useRunner.ts");
    expect(runner).toMatch(/materializeRaster/);
    // input source is materialized
    const execIdx = runner.indexOf("useCase.execute");
    const matIdx = runner.indexOf("materializeRaster");
    expect(matIdx).toBeGreaterThanOrEqual(0);
    expect(matIdx).toBeLessThan(execIdx); // materialize happens BEFORE execute
    // reused resume artifacts (prewhiten + variants) are materialized too
    expect(runner).toMatch(/resume\.preWhiten/);
    expect(runner).toMatch(/resume\.variants/);
  });

  it("raster exposes provider/bitmap accessors so materialize can rehydrate + re-carry them", () => {
    const raster = read("src/ui/lib/raster.ts");
    expect(raster).toMatch(/export function getDownloadBlobProvider/);
    expect(raster).toMatch(/export function getDisplayBitmap/);
  });

  // ---- Regression: the Reset->Run "zero elements" crash ----
  // resetRun() clears the session (deletes the input blob). A restored input is
  // an EMPTY placeholder whose pixels live ONLY in that blob, so reset MUST
  // materialize it to full-res BEFORE clearSession, or the next Run encodes an
  // empty buffer and throws "zero elements".
  it("resetRun materializes a restored input BEFORE clearSession deletes its blob", () => {
    const store = read("src/ui/store.ts");
    // the IMPLEMENTATION (async arrow), not the interface type declaration
    const reset = store.slice(store.indexOf("resetRun: async"), store.indexOf("hydrate: async"));
    expect(reset).toMatch(/materializeRaster/);
    // only an EMPTY placeholder is materialized (live inputs pass through)
    expect(reset).toMatch(/data\.length === 0/);
    // ordering: materialize must precede the actual clearSession CALL that
    // deletes the blob (match the `void clearSession(` call, not the comment).
    const idxMat = reset.indexOf("materializeRaster");
    const idxClear = reset.indexOf("void clearSession(");
    expect(idxMat).toBeGreaterThanOrEqual(0);
    expect(idxClear).toBeGreaterThanOrEqual(0);
    expect(idxMat).toBeLessThan(idxClear);
  });
});
