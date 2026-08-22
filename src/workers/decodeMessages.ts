// Typed messages for the image-decode Web Worker. The worker decodes a PNG Blob
// into raw RGBA entirely off the main thread (createImageBitmap + OffscreenCanvas
// + getImageData), transferring the pixel ArrayBuffer back zero-copy.

export interface DecodeRequest {
  /** correlates a response to its request */
  id: number;
  blob: Blob;
}

export type DecodeResponse =
  | { id: number; ok: true; width: number; height: number; buffer: ArrayBuffer }
  | { id: number; ok: false; error: string };
