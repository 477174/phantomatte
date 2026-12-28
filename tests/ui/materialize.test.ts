// Unit tests for materializeRaster: the fix for the RESUME crash. A restored
// image is a lightweight placeholder (real dims, EMPTY pixel buffer) so restore
// never retains ~500MB of full-res RGBA. But the pipeline ENCODES its source
// image (classify/pre-whiten/recolor -> codec.encode -> new ImageData(data,w,h)),
// which throws "The input data has zero elements" on an empty buffer. Before a
// run/resume we must materialize such placeholders back to full-resolution RGBA
// from their persisted PNG blob. These tests pin that contract.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { materializeRaster } from "@/ui/store.ts";
import {
  registerDownloadBlob,
  registerDisplayBitmap,
  getDisplayBitmap,
  getDownloadBlobProvider,
} from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";

const EMPTY = new Uint8Array(0);
const placeholder = (w: number, h: number): RasterImage => ({ width: w, height: h, channels: 4, data: EMPTY });
const live = (w: number, h: number): RasterImage => ({ width: w, height: h, channels: 4, data: new Uint8Array(w * h * 4).fill(7) });
const fakeBitmap = (w: number, h: number) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

// codec.decode (inside the store) uses createImageBitmap + a 2D canvas + getImageData.
// jsdom provides none of those, so install spyable stubs that yield a full-res
// RGBA buffer of the decoded dimensions.
beforeEach(() => {
  (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = vi.fn(
    async () => fakeBitmap(8, 8),
  );
  (globalThis as unknown as { ImageData: unknown }).ImageData = class {
    constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
  };
  const orig = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag === "canvas") {
      const ctx = {
        drawImage: vi.fn(),
        putImageData: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(200),
        }),
      } as unknown as CanvasRenderingContext2D;
      return { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLElement;
    }
    return orig(tag);
  });
});
afterEach(() => vi.restoreAllMocks());

describe("materializeRaster", () => {
  it("returns null for a nullish image", async () => {
    expect(await materializeRaster(null)).toBeNull();
    expect(await materializeRaster(undefined)).toBeNull();
  });

  it("returns a live (non-empty) image unchanged, WITHOUT decoding", async () => {
    const img = live(4, 4);
    const provider = vi.fn(async () => new Blob([new Uint8Array([1])]));
    registerDownloadBlob(img, provider);
    const out = await materializeRaster(img);
    expect(out).toBe(img); // same reference, no work
    expect(provider).not.toHaveBeenCalled();
    expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
  });

  it("returns a placeholder unchanged when no download-blob provider is registered", async () => {
    const img = placeholder(100, 100);
    const out = await materializeRaster(img);
    expect(out).toBe(img);
    expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
  });

  it("returns the placeholder unchanged when the provider yields no blob", async () => {
    const img = placeholder(100, 100);
    registerDownloadBlob(img, async () => null);
    const out = await materializeRaster(img);
    expect(out).toBe(img);
  });

  it("decodes an EMPTY placeholder back to full-resolution RGBA from its blob", async () => {
    const img = placeholder(2048, 2048);
    const blob = new Blob([new Uint8Array([9, 9, 9, 9])], { type: "image/png" });
    registerDownloadBlob(img, async () => blob);

    const out = await materializeRaster(img);
    expect(out).not.toBe(img);
    // real pixels now present (was the crash: empty -> ImageData zero elements)
    expect(out!.data.length).toBeGreaterThan(0);
    expect(out!.data.length).toBe(out!.width * out!.height * 4);
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(1);
  });

  it("carries the display bitmap + download provider onto the materialized image", async () => {
    const img = placeholder(64, 64);
    const bmp = fakeBitmap(32, 32);
    const provider = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    registerDisplayBitmap(img, bmp);
    registerDownloadBlob(img, provider);

    const out = await materializeRaster(img);
    expect(getDisplayBitmap(out!)).toBe(bmp); // preview blit still works
    expect(getDownloadBlobProvider(out!)).toBe(provider); // downloads still lazy
  });
});
