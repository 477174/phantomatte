// Web Worker: runs the pure domain solve off the main thread. Imports ONLY pure
// domain code (no SDK, no DOM).

import { solve } from "@/domain/compositing.ts";
import type { SolveRequest, SolveResponse } from "./solveMessages.ts";

self.onmessage = (ev: MessageEvent<SolveRequest>) => {
  const { bands, width, height, keys } = ev.data;
  const post = (m: SolveResponse) => (self as unknown as Worker).postMessage(m);
  try {
    const output = solve(bands, height, width, keys, (fraction) => post({ type: "progress", fraction }));
    post({ type: "done", output });
  } catch (err) {
    post({ type: "error", error: (err as Error).message });
  }
};
