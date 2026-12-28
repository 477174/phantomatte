// ImageCodecPort via browser Canvas APIs. decode: bytes -> RasterImage (RGBA);
// encode: RasterImage -> PNG/other Blob. Works on main thread or worker
// (OffscreenCanvas). Never leaks raw errors -> CodecError.

import { CodecError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import { blobToBytes, bytesToBase64 } from "./blob.ts";

function makeCanvas(w: number, h: number): { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; canvas: HTMLCanvasElement | OffscreenCanvas } {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new CodecError("no 2d context (OffscreenCanvas)");
    return { ctx, canvas };
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new CodecError("no 2d context");
  return { ctx, canvas };
}

export class CanvasCodec implements ImageCodecPort {
  async decode(bytes: Uint8Array): Promise<RasterImage> {
    try {
      const blob = new Blob([bytes as BlobPart]);
      const bmp = await createImageBitmap(blob);
      const width = bmp.width;
      const height = bmp.height;
      const { ctx } = makeCanvas(width, height);
      ctx.drawImage(bmp, 0, 0);
      const id = ctx.getImageData(0, 0, width, height);
      bmp.close?.(); // must read width/height BEFORE close (close zeroes them)
      // Copy via a byte view honoring the ImageData's offset/length (buffer may
      // be shared/offset — slicing the raw buffer can go out of bounds).
      const src = new Uint8Array(id.data.buffer, id.data.byteOffset, id.data.byteLength);
      return { width, height, channels: 4, data: src.slice() };
    } catch (err) {
      throw new CodecError(`decode failed: ${(err as Error).message}`);
    }
  }

  async encode(image: RasterImage, fmt = "image/png"): Promise<Blob> {
    try {
      const { ctx, canvas } = makeCanvas(image.width, image.height);
      const rgba = toRgba(image);
      const id = new ImageData(new Uint8ClampedArray(rgba), image.width, image.height);
      ctx.putImageData(id, 0, 0);
      if (canvas instanceof OffscreenCanvas) return await canvas.convertToBlob({ type: fmt });
      return await new Promise<Blob>((resolve, reject) =>
        (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new CodecError("toBlob null"))), fmt),
      );
    } catch (err) {
      throw new CodecError(`encode failed: ${(err as Error).message}`);
    }
  }
}

/** Data-URI PNG (used by the OpenAI classifier input_image). */
export async function toDataUri(codec: ImageCodecPort, image: RasterImage): Promise<string> {
  const blob = await codec.encode(image, "image/png");
  const buf = await blobToBytes(blob);
  return `data:image/png;base64,${bytesToBase64(buf)}`;
}

function toRgba(image: RasterImage): Uint8Array {
  if (image.channels === 4) return image.data;
  const out = new Uint8Array(image.width * image.height * 4);
  for (let i = 0; i < image.width * image.height; i++) {
    out[i * 4] = image.data[i * 3];
    out[i * 4 + 1] = image.data[i * 3 + 1];
    out[i * 4 + 2] = image.data[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}
