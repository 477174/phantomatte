// Bridges the UI to the composition root + event bus. Owns the AbortController.

import { useCallback, useRef } from "react";
import { buildContainer } from "@/composition/container.ts";
import { EventBus } from "@/events/eventBus.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import { useStore, subscribeBus } from "@/ui/store.ts";
import type { RasterImage } from "@/domain/models.ts";

export function useRunner() {
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    const { keys, settings, inputImage, hasKeys, startRun } = useStore.getState();
    if (!inputImage || !hasKeys) return;
    startRun();

    const bus = new EventBus();
    const unsub = subscribeBus(bus);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { useCase } = await buildContainer({
        provider: "live",
        keys,
        settings,
        bus,
        makeWorker: () => new Worker(new URL("../workers/solve.worker.ts", import.meta.url), { type: "module" }),
      });
      await useCase.execute(inputImage, controller.signal);
    } catch {
      // errors are surfaced via PipelineFailed/PipelineCancelled events
    } finally {
      unsub();
      abortRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  return { run, cancel };
}

/** Decode an uploaded file into a RasterImage via the canvas codec. */
export async function decodeFile(file: File): Promise<RasterImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new CanvasCodec().decode(bytes);
}
