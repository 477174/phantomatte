// Typed messages for the image-decode Web Worker. On session restore the worker
// decodes a persisted PNG Blob entirely off the main thread and returns ONLY:
//  - the full-resolution dimensions (width/height), and
//  - a display-sized ImageBitmap (downscaled to <= maxDisplayDim), transferred so
//    the main thread paints it with a cheap ctx.drawImage(bitmap).
//
// It deliberately does NOT return the full-resolution RGBA pixel buffer: keeping
// 8 full-res buffers (~67MB each) in memory during restore grew the JS heap by
// ~500MB and caused GC/allocation stalls that blocked the main loop. The
// full-resolution pixels are re-decoded ON DEMAND from the persisted blob only
// when a download is requested.

export interface DecodeRequest {
  /** correlates a response to its request */
  id: number;
  blob: Blob;
  /** longest display edge for the returned ImageBitmap */
  maxDisplayDim: number;
}

export type DecodeResponse =
  | {
      id: number;
      ok: true;
      /** full-resolution dimensions (for canvas sizing + layout math) */
      width: number;
      height: number;
      /** display-ready, downscaled bitmap (for cheap on-screen paint) */
      bitmap: ImageBitmap;
    }
  | { id: number; ok: false; error: string };
