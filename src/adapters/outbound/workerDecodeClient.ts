// Decodes persisted PNG blobs for session restore OFF the main thread via a Web
// Worker. One reusable worker handles a queue of blobs; each decode returns the
// full-resolution DIMENSIONS plus a display-sized ImageBitmap (transferred
// zero-copy) — NOT the full-res RGBA. Keeping full-res buffers resident during
// restore grew the heap ~500MB and caused GC/allocation stalls that froze the
// main loop. Full-res pixels are re-decoded on demand for downloads.
//
// Falls back to createImageBitmap (or the canvas codec) on the main thread when
// no Worker is available (jsdom / old browsers).

import type { ImageCodecPort } from "@/application/ports.ts";
import type { DecodeRequest, DecodeResponse } from "@/workers/decodeMessages.ts";
import { MAX_DISPLAY_DIM } from "@/ui/lib/raster.ts";

/**
 * Result of decoding a persisted blob for DISPLAY:
 *  - `width`/`height`: full-resolution dimensions (for canvas sizing + layout);
 *  - `bitmap`: a display-sized ImageBitmap produced OFF the main thread, so the
 *    preview canvas paints it cheaply. `null` only in environments without
 *    ImageBitmap (jsdom) — the full-res pixels are never retained here.
 */
export interface DecodedImage {
  width: number;
  height: number;
  bitmap: ImageBitmap | null;
}

export interface ImageDecoderPort {
  /** Decode a PNG blob for display. Rejects with AbortError if the signal fires. */
  decodeBlob(blob: Blob, signal?: AbortSignal): Promise<DecodedImage>;
  /** Release the worker (call when hydration finishes / is cancelled). */
  dispose(): void;
}

interface Pending {
  resolve: (r: DecodedImage) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export class WorkerDecodeClient implements ImageDecoderPort {
  private worker: Worker | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();

  /**
   * @param makeWorker builds the decode worker (injected so tests can stub it).
   * @param fallback   codec used when no Worker is available (main-thread decode).
   */
  constructor(
    private readonly makeWorker: (() => Worker) | null,
    private readonly fallback: ImageCodecPort,
  ) {}

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    // No factory injected → main-thread fallback. A factory is only supplied in
    // environments that actually have Workers (composition root / tests stub it),
    // so we DON'T gate on the global `Worker` here — that let jsdom+stub tests run
    // the real worker path while production still supplies a real Worker.
    if (!this.makeWorker) return null;
    let w: Worker;
    try {
      w = this.makeWorker();
    } catch {
      return null; // fall back to main-thread decode
    }
    w.onmessage = (ev: MessageEvent<DecodeResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (p.signal && p.onAbort) p.signal.removeEventListener("abort", p.onAbort);
      if (msg.ok) {
        p.resolve({ width: msg.width, height: msg.height, bitmap: msg.bitmap });
      } else {
        p.reject(new Error(msg.error));
      }
    };
    w.onerror = (e) => {
      // fail every in-flight decode; the caller may retry via fallback
      for (const [, p] of this.pending) p.reject(new Error(e.message || "decode worker error"));
      this.pending.clear();
    };
    this.worker = w;
    return w;
  }

  async decodeBlob(blob: Blob, signal?: AbortSignal): Promise<DecodedImage> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const worker = this.ensureWorker();
    if (!worker) {
      // main-thread fallback (unsupported env): decode just enough for display,
      // still honoring abort. Prefer createImageBitmap; else use the codec only
      // to read dimensions (no full-res retention here).
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(blob);
        if (signal?.aborted) { bitmap.close?.(); throw new DOMException("Aborted", "AbortError"); }
        return { width: bitmap.width, height: bitmap.height, bitmap };
      }
      const bytes = new Uint8Array(await blobBytes(blob));
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const img = await this.fallback.decode(bytes);
      return { width: img.width, height: img.height, bitmap: null };
    }

    const id = ++this.seq;
    return new Promise<DecodedImage>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve, reject, signal, onAbort });
      const req: DecodeRequest = { id, blob, maxDisplayDim: MAX_DISPLAY_DIM };
      worker.postMessage(req);
    });
  }

  dispose(): void {
    for (const [, p] of this.pending) p.reject(new DOMException("Aborted", "AbortError"));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}

/** Read a Blob's bytes, tolerating environments where Blob.arrayBuffer is absent. */
async function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Response(blob).arrayBuffer();
}
