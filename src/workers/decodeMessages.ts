// Typed messages for the image-decode Web Worker. The worker decodes a PNG Blob
// entirely off the main thread and returns BOTH:
//  - a display-sized ImageBitmap (downscaled to <= maxDisplayDim), transferred so
//    the main thread paints it with a cheap ctx.drawImage(bitmap) (~ms) instead
//    of rebuilding a full-res canvas (toImageData + putImageData = 100s of ms);
//  - the full-resolution RGBA ArrayBuffer (also transferred zero-copy) so
//    downloads keep original quality.

export interface DecodeRequest {
  /** correlates a response to its request */
  id: number;
  blob: Blob;
  /** longest display edge for the returned ImageBitmap (full-res RGBA is always returned) */
  maxDisplayDim: number;
}

export type DecodeResponse =
  | {
      id: number;
      ok: true;
      /** full-resolution dimensions + RGBA pixels (for downloads) */
      width: number;
      height: number;
      buffer: ArrayBuffer;
      /** display-ready, downscaled bitmap (for cheap on-screen paint) */
      bitmap: ImageBitmap;
    }
  | { id: number; ok: false; error: string };
