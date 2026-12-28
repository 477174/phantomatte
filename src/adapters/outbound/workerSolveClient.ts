// SolvePort backed by the Web Worker. Transfers band buffers, relays progress,
// resolves SolveOutput. Falls back to inline solve if Worker is unavailable.

import { solve as inlineSolve } from "@/domain/compositing.ts";
import type { SolveOutput } from "@/domain/models.ts";
import type { SolvePort } from "@/application/ports.ts";
import type { SolveRequest, SolveResponse } from "@/workers/solveMessages.ts";

export class WorkerSolveClient implements SolvePort {
  constructor(private readonly makeWorker: () => Worker) {}

  async solve(
    bands: Uint8Array[],
    width: number,
    height: number,
    keys: string[],
    onProgress?: (f: number) => void,
    signal?: AbortSignal,
  ): Promise<SolveOutput> {
    if (typeof Worker === "undefined") {
      return inlineSolve(bands, height, width, keys, onProgress);
    }
    const worker = this.makeWorker();
    return new Promise<SolveOutput>((resolve, reject) => {
      const onAbort = () => {
        worker.terminate();
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      worker.onmessage = (ev: MessageEvent<SolveResponse>) => {
        const msg = ev.data;
        if (msg.type === "progress") {
          onProgress?.(msg.fraction);
        } else if (msg.type === "done") {
          signal?.removeEventListener("abort", onAbort);
          worker.terminate();
          resolve(msg.output);
        } else if (msg.type === "error") {
          signal?.removeEventListener("abort", onAbort);
          worker.terminate();
          reject(new Error(msg.error));
        }
      };
      worker.onerror = (e) => {
        worker.terminate();
        reject(new Error(e.message));
      };

      const req: SolveRequest = { bands, width, height, keys };
      worker.postMessage(req, bands.map((b) => b.buffer));
    });
  }
}
