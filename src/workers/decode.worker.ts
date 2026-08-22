// Web Worker: decode PNG blobs OFF the main thread using createImageBitmap.
// Returns the full-resolution DIMENSIONS plus a DISPLAY-SIZED ImageBitmap
// (transferred zero-copy), so the main thread only does a cheap
// ctx.drawImage(bitmap). It intentionally does NOT return full-res RGBA: keeping
// those (~67MB each) resident during restore grew the heap ~500MB and caused the
// GC/allocation stalls that froze the main loop. Full-res pixels are re-decoded
// on demand for downloads.
//
// Imports NOTHING from the app (no DOM globals beyond worker-safe APIs), so it
// stays a small standalone chunk.

import type { DecodeRequest, DecodeResponse } from "./decodeMessages.ts";

self.onmessage = async (ev: MessageEvent<DecodeRequest>) => {
  const { id, blob, maxDisplayDim } = ev.data;
  const post = (m: DecodeResponse, transfer?: Transferable[]) =>
    (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    // Read intrinsic dimensions cheaply from a probe bitmap, then produce the
    // downscaled display bitmap. Both createImageBitmap calls run off-thread.
    const probe = await createImageBitmap(blob);
    const width = probe.width;
    const height = probe.height;
    probe.close();

    const scale = Math.min(1, maxDisplayDim / Math.max(width, height));
    const bitmap =
      scale < 1
        ? await createImageBitmap(blob, {
            resizeWidth: Math.max(1, Math.round(width * scale)),
            resizeHeight: Math.max(1, Math.round(height * scale)),
            resizeQuality: "low",
          })
        : await createImageBitmap(blob);

    post({ id, ok: true, width, height, bitmap }, [bitmap]);
  } catch (err) {
    post({ id, ok: false, error: (err as Error).message });
  }
};
