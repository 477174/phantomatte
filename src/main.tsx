import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/ui/App.tsx";
import { setDecoderFactory } from "@/ui/store.ts";
import { WorkerDecodeClient } from "@/adapters/outbound/workerDecodeClient.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import "@/ui/styles.css";

// Composition: session-restore image decoding runs in a real module Web Worker
// (off the main thread) with a main-thread canvas-codec fallback. This keeps the
// UI — and the restore dialog's Cancel button — responsive while large persisted
// images are decoded.
setDecoderFactory(() =>
  new WorkerDecodeClient(
    () => new Worker(new URL("./workers/decode.worker.ts", import.meta.url), { type: "module" }),
    new CanvasCodec(),
  ),
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
