// Bridges the UI to the composition root + event bus. Owns the AbortController.

import { useCallback, useRef } from "react";
import { buildContainer } from "@/composition/container.ts";
import { EventBus } from "@/events/eventBus.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import { useStore, subscribeBus } from "@/ui/store.ts";
import type { ResumeState } from "@/application/extractAlphaUseCase.ts";
import type { RasterImage } from "@/domain/models.ts";

export function useRunner() {
  const abortRef = useRef<AbortController | null>(null);

  const start = useCallback(async (mode: "run" | "resume") => {
    const state = useStore.getState();
    const { keys, settings, inputImage, hasKeys } = state;
    if (!inputImage || !hasKeys) return;

    // Build a resume payload from the current run's artifacts BEFORE we mutate
    // it, so already-billed AI stages are reused instead of re-called. Only reuse
    // REAL decoded images — during hydrate a variant/pre-whiten may still hold the
    // 1x1 placeholder until its blob decodes; reusing that would corrupt output,
    // so we treat a placeholder-sized image as "not yet available" (re-generate).
    const isReal = (img?: RasterImage | null): boolean => !!img && img.width > 1 && img.height > 1;
    const resume: ResumeState | undefined =
      mode === "resume"
        ? {
            classification: state.run.classification ?? undefined,
            preWhiten: isReal(state.run.preWhiten?.image) ? state.run.preWhiten ?? undefined : undefined,
            variants: (() => {
              const real = state.run.variants.filter((v) => isReal(v.image));
              return real.length ? real : undefined;
            })(),
          }
        : undefined;

    if (mode === "resume") state.resumeRun();
    else state.startRun();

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
      await useCase.execute(inputImage, controller.signal, resume);
    } catch {
      // errors are surfaced via PipelineFailed/PipelineCancelled events
    } finally {
      unsub();
      abortRef.current = null;
    }
  }, []);

  const run = useCallback(() => start("run"), [start]);
  const resume = useCallback(() => start("resume"), [start]);
  const cancel = useCallback(() => abortRef.current?.abort(), []);

  return { run, resume, cancel };
}

/** Decode an uploaded file into a RasterImage via the canvas codec. */
export async function decodeFile(file: File): Promise<RasterImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new CanvasCodec().decode(bytes);
}
