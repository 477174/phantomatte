// Web Worker: decode PNG blobs OFF the main thread using OffscreenCanvas. Returns
// (a) a DISPLAY-SIZED ImageBitmap so the main thread only does a cheap
// drawImage(bitmap), and (b) the full-resolution RGBA buffer for downloads — both
// transferred zero-copy. This is the fix for "loading blocks the main thread":
// the expensive createImageBitmap + getImageData + downscale all run here, so the
// UI (and the loading dialog's Cancel button) stay responsive during restore.
//
// Imports NOTHING from the app (no DOM globals beyond worker-safe APIs), so it
// stays a small standalone chunk.

import type { DecodeRequest, DecodeResponse } from "./decodeMessages.ts";

self.onmessage = async (ev: MessageEvent<DecodeRequest>) => {
  const { id, blob, maxDisplayDim } = ev.data;
  const post = (m: DecodeResponse, transfer?: Transferable[]) =>
    (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const bmp = await createImageBitmap(blob);
    const width = bmp.width;
    const height = bmp.height;

    // full-resolution RGBA (for downloads) — done here so the main thread never
    // touches getImageData on a large image.
    const full = new OffscreenCanvas(width, height);
    const fctx = full.getContext("2d");
    if (!fctx) throw new Error("no 2d context (OffscreenCanvas)");
    fctx.drawImage(bmp, 0, 0);
    const buffer = fctx.getImageData(0, 0, width, height).data.buffer;

    // display-sized ImageBitmap (for cheap on-screen paint). createImageBitmap
    // with resize runs off-thread; falls back to the full bitmap if unsupported.
    const scale = Math.min(1, maxDisplayDim / Math.max(width, height));
    let bitmap: ImageBitmap;
    if (scale < 1) {
      bitmap = await createImageBitmap(blob, {
        resizeWidth: Math.max(1, Math.round(width * scale)),
        resizeHeight: Math.max(1, Math.round(height * scale)),
        resizeQuality: "low",
      });
    } else {
      bitmap = await createImageBitmap(blob);
    }
    bmp.close();

    post({ id, ok: true, width, height, buffer, bitmap }, [buffer, bitmap]);
  } catch (err) {
    post({ id, ok: false, error: (err as Error).message });
  }
};
