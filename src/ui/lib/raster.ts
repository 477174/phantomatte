import type { RasterImage } from "@/domain/models.ts";

/** Paint a RasterImage into a canvas element. */
export function drawRaster(canvas: HTMLCanvasElement, img: RasterImage): void {
  if (!img.width || !img.height) return;
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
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
  ctx.putImageData(new ImageData(rgba, img.width, img.height), 0, 0);
}

/** RasterImage -> object URL PNG (for <img> / download). */
export async function rasterToUrl(img: RasterImage): Promise<string> {
  const canvas = document.createElement("canvas");
  drawRaster(canvas, img);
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
