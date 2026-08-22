import type { RasterImage } from "@/domain/models.ts";

// Cap the on-screen canvas backing store. Previews/thumbnails never need more
// than a screen-sized raster; a restored full-resolution image (e.g. 2048x2048 =
// a 16MB backing store + 16MB ImageData per canvas) rendered into every preview
// canvas is wasteful. Downscale for DISPLAY; the full-res RasterImage is kept for
// downloads.
export const MAX_DISPLAY_DIM = 1024;

// Display-bitmap cache. When an image was decoded in the worker, it hands back a
// DISPLAY-SIZED ImageBitmap that we register here (keyed by the RasterImage).
// drawRaster then paints it with a cheap ctx.drawImage(bitmap) — the main thread
// never runs toImageData/putImageData on a full-res buffer (that was the ~0.5-1s
// per-image block that froze the UI during session restore).
const displayBitmaps = new WeakMap<RasterImage, ImageBitmap>();

/** Register a display-ready ImageBitmap for a RasterImage (from the decode worker). */
export function registerDisplayBitmap(img: RasterImage, bitmap: ImageBitmap): void {
  displayBitmaps.set(img, bitmap);
}

/** Paint a RasterImage into a canvas element (downscaled for display). */
export function drawRaster(canvas: HTMLCanvasElement, img: RasterImage): void {
  if (!img.width || !img.height) return;

  // Fast path: a worker-decoded, display-sized ImageBitmap — just blit it. This
  // keeps the main thread free (~ms) versus rebuilding a full-res canvas.
  const bmp = displayBitmaps.get(img);
  if (bmp) {
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(bmp, 0, 0);
    return;
  }

  const scale = Math.min(1, MAX_DISPLAY_DIM / Math.max(img.width, img.height));
  if (scale < 1) {
    const src = toCanvasSource(img);
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return;
  }
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.putImageData(toImageData(img), 0, 0);
}

function toImageData(img: RasterImage): ImageData {
  const rgba = new Uint8ClampedArray(img.width * img.height * 4);
  if (img.channels === 4) {
    rgba.set(img.data.subarray(0, rgba.length));
  } else {
    for (let i = 0; i < img.width * img.height; i++) {
      rgba[i * 4] = img.data[i * 3];
      rgba[i * 4 + 1] = img.data[i * 3 + 1];
      rgba[i * 4 + 2] = img.data[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  }
  return new ImageData(rgba, img.width, img.height);
}

function toCanvasSource(img: RasterImage): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(toImageData(img), 0, 0);
  return c;
}

/** RasterImage -> object URL PNG at FULL resolution (for <img> / download).
 * Never uses the display-bitmap fast path — downloads must keep original size. */
export async function rasterToUrl(img: RasterImage): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.putImageData(toImageData(img), 0, 0);
  return await new Promise<string>((resolve) =>
    canvas.toBlob((b) => resolve(b ? URL.createObjectURL(b) : ""), "image/png"),
  );
}

function triggerDownload(url: string, filename: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

/** Download a RasterImage as a PNG. */
export async function downloadRaster(img: RasterImage, filename: string): Promise<void> {
  const url = await rasterToUrl(img);
  triggerDownload(url, filename);
  URL.revokeObjectURL(url);
}

/** Download any JSON-serializable value. */
export function downloadJson(value: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  URL.revokeObjectURL(url);
}
