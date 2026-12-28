// Unit tests for the preview render fast-path: when a worker-decoded display
// ImageBitmap is registered for a RasterImage, drawRaster must blit THAT bitmap
// (cheap drawImage) and NOT rebuild a full-res canvas via putImageData. This is
// the fix for the main-thread block during session restore.

import { describe, it, expect, beforeEach, vi } from "vitest";
import { drawRaster, registerDisplayBitmap, registerDownloadBlob, getDownloadBlobProvider, getDisplayBitmap, rasterToUrl, MAX_DISPLAY_DIM } from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";

// jsdom canvas is a no-op stub; install a spyable 2d context so we can assert
// which paint method drawRaster uses.
function stubCanvas() {
  const drawImage = vi.fn();
  const putImageData = vi.fn();
  const ctx = { drawImage, putImageData } as unknown as CanvasRenderingContext2D;
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, drawImage, putImageData };
}



const bigImg = (): RasterImage => ({ width: 4096, height: 4096, channels: 4, data: new Uint8Array(4) });
const fakeBitmap = (w: number, h: number) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

describe("drawRaster display fast-path", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // drawRaster's downscale fallback creates its OWN intermediate canvas via
    // document.createElement("canvas"); give those a spyable context too.
    const orig = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "canvas") {
        const ctx = { drawImage: vi.fn(), putImageData: vi.fn() } as unknown as CanvasRenderingContext2D;
        return { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLElement;
      }
      return orig(tag);
    });
    // jsdom lacks ImageData (needs the canvas pkg); a constructor stub suffices
    (globalThis as unknown as { ImageData: unknown }).ImageData = class { constructor(public data: unknown, public width: number, public height: number) {} };
  });

  it("blits the registered display bitmap via drawImage (no full-res putImageData)", () => {
    const img = bigImg();
    registerDisplayBitmap(img, fakeBitmap(1024, 1024));
    const { canvas, drawImage, putImageData } = stubCanvas();
    drawRaster(canvas, img);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(putImageData).not.toHaveBeenCalled();
    // canvas is sized to the DISPLAY bitmap, not the 4096 original
    expect(canvas.width).toBe(1024);
    expect(canvas.height).toBe(1024);
  });

  it("without a registered bitmap, falls back to the downscale path", () => {
    const img: RasterImage = { width: 2048, height: 2048, channels: 4, data: new Uint8Array(2048 * 2048 * 4) };
    const { canvas, drawImage } = stubCanvas();
    drawRaster(canvas, img);
    // downscaled onto a display-capped canvas (<= MAX_DISPLAY_DIM), via drawImage
    expect(canvas.width).toBeLessThanOrEqual(MAX_DISPLAY_DIM);
    expect(drawImage).toHaveBeenCalled();
  });

  it("a placeholder with EMPTY pixel data + no bitmap paints nothing (no crash)", () => {
    const img: RasterImage = { width: 4096, height: 4096, channels: 4, data: new Uint8Array(0) };
    const { canvas, drawImage, putImageData } = stubCanvas();
    expect(() => drawRaster(canvas, img)).not.toThrow();
    expect(drawImage).not.toHaveBeenCalled();
    expect(putImageData).not.toHaveBeenCalled();
  });
});

describe("rasterToUrl download source", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as unknown as { URL: { createObjectURL: unknown } }).URL.createObjectURL = vi.fn(() => "blob:full-res");
  });

  it("downloads the registered full-res PNG blob WITHOUT decoding it (restored image)", async () => {
    // a restored placeholder: real dims, empty pixels, but a full-res blob provider
    const img: RasterImage = { width: 4096, height: 4096, channels: 4, data: new Uint8Array(0) };
    const fullBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
    const provider = vi.fn(async () => fullBlob);
    registerDownloadBlob(img, provider);
    const createEl = vi.spyOn(document, "createElement");
    const url = await rasterToUrl(img);
    expect(provider).toHaveBeenCalledOnce();
    expect(url).toBe("blob:full-res");
    // must NOT build a canvas to re-encode (no decode of full-res into memory)
    expect(createEl).not.toHaveBeenCalledWith("canvas");
  });
});

describe("registry accessors (used by materializeRaster)", () => {
  it("getDownloadBlobProvider returns the registered provider (undefined otherwise)", () => {
    const a: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(0) };
    const b: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(0) };
    const provider = async () => new Blob([new Uint8Array([1])]);
    registerDownloadBlob(a, provider);
    expect(getDownloadBlobProvider(a)).toBe(provider);
    expect(getDownloadBlobProvider(b)).toBeUndefined();
  });

  it("getDisplayBitmap returns the registered bitmap (undefined otherwise)", () => {
    const a: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(0) };
    const b: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(0) };
    const bmp = { width: 2, height: 2, close() {} } as unknown as ImageBitmap;
    registerDisplayBitmap(a, bmp);
    expect(getDisplayBitmap(a)).toBe(bmp);
    expect(getDisplayBitmap(b)).toBeUndefined();
  });
});
