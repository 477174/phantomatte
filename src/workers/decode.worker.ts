// Web Worker: decode PNG blobs to raw RGBA OFF the main thread using
// OffscreenCanvas. This is the fix for the "loading blocks the main thread"
// problem — createImageBitmap + getImageData + the pixel copy all run here, so
// the UI (and the Cancel button) stay responsive during session restore.
//
// Imports NOTHING from the app (no DOM globals beyond worker-safe APIs), so it
// stays a small standalone chunk.

import type { DecodeRequest, DecodeResponse } from "./decodeMessages.ts";

self.onmessage = async (ev: MessageEvent<DecodeRequest>) => {
  const { id, blob } = ev.data;
  const post = (m: DecodeResponse, transfer?: Transferable[]) =>
    (self as unknown as Worker).postMessage(m, transfer ?? []);
  try {
    const bmp = await createImageBitmap(blob);
    const width = bmp.width;
    const height = bmp.height;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context (OffscreenCanvas)");
    ctx.drawImage(bmp, 0, 0);
    const id2 = ctx.getImageData(0, 0, width, height);
    bmp.close();
    // transfer the underlying buffer back zero-copy
    const buffer = id2.data.buffer;
    post({ id, ok: true, width, height, buffer }, [buffer]);
  } catch (err) {
    post({ id, ok: false, error: (err as Error).message });
  }
};
