// Decodes persisted PNG blobs to RasterImage OFF the main thread via a Web
// Worker (OffscreenCanvas). One reusable worker handles a queue of blobs; each
// decode transfers its pixel buffer back zero-copy. Falls back to the synchronous
// canvas codec when Worker/OffscreenCanvas is unavailable (jsdom, old browsers).
//
// This is what keeps the UI responsive during session restore: the heavy
// createImageBitmap + getImageData + pixel copy run in the worker, so the main
// thread (and the Cancel button) never block.

import type { RasterImage } from "@/domain/models.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { DecodeRequest, DecodeResponse } from "@/workers/decodeMessages.ts";

export interface ImageDecoderPort {
  /** Decode a PNG blob to raw RGBA. Rejects with AbortError if the signal fires. */
  decodeBlob(blob: Blob, signal?: AbortSignal): Promise<RasterImage>;
  /** Release the worker (call when hydration finishes / is cancelled). */
  dispose(): void;
}

interface Pending {
  resolve: (img: RasterImage) => void;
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
        p.resolve({ width: msg.width, height: msg.height, channels: 4, data: new Uint8Array(msg.buffer) });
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

  async decodeBlob(blob: Blob, signal?: AbortSignal): Promise<RasterImage> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const worker = this.ensureWorker();
    if (!worker) {
      // main-thread fallback (unsupported env): still honor abort
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const bytes = new Uint8Array(await blobBytes(blob));
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return this.fallback.decode(bytes);
    }

    const id = ++this.seq;
    return new Promise<RasterImage>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve, reject, signal, onAbort });
      const req: DecodeRequest = { id, blob };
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
