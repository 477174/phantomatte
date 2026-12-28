// Bridges the UI to the composition root + event bus. Owns the AbortController.

import { useCallback, useRef } from "react";
import { buildContainer } from "@/composition/container.ts";
import { EventBus } from "@/events/eventBus.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import { loadDemoBundle } from "@/adapters/outbound/demoProvider.ts";
import { defaultSettings } from "@/application/settings.ts";
import { useStore, subscribeBus, materializeRaster } from "@/ui/store.ts";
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

    // A RESTORED session carries lightweight image placeholders (real dims, EMPTY
    // pixel buffer) so restore never retains ~500MB of full-res RGBA. But the
    // pipeline needs REAL pixels: classify/pre-whiten/recolor all `codec.encode`
    // the source image, and solve reads the variant bands. Encoding an empty
    // buffer throws "The input data has zero elements" — the resume crash. So
    // materialize the input (and every reused artifact) back to full-res from its
    // persisted PNG blob BEFORE handing them to the use case.
    const sourceImage = (await materializeRaster(inputImage)) ?? inputImage;
    if (resume) {
      if (resume.preWhiten) {
        const image = (await materializeRaster(resume.preWhiten.image)) ?? resume.preWhiten.image;
        resume.preWhiten = { ...resume.preWhiten, image };
      }
      if (resume.variants) {
        resume.variants = await Promise.all(
          resume.variants.map(async (v) => ({ ...v, image: (await materializeRaster(v.image)) ?? v.image })),
        );
      }
    }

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
      await useCase.execute(sourceImage, controller.signal, resume);
    } catch {
      // errors are surfaced via PipelineFailed/PipelineCancelled events
    } finally {
      unsub();
      abortRef.current = null;
    }
  }, []);

  const runDemo = useCallback(async () => {
    if (useStore.getState().run.running) return;
    if (useStore.getState().locked) {
      await useStore.getState().resetRun();
    }

    const controller = new AbortController();
    abortRef.current = controller;
    let unsub: (() => void) | null = null;

    try {
      const bundle = await loadDemoBundle(import.meta.env.BASE_URL, new CanvasCodec(), controller.signal);
      useStore.getState().setInputImage(bundle.input);
      useStore.getState().startRun();

      const bus = new EventBus();
      unsub = subscribeBus(bus);
      const { useCase } = await buildContainer({
        provider: "demo",
        demoBundle: bundle,
        demoStepDelayMs: 150,
        settings: defaultSettings(),
        bus,
        makeWorker: () => new Worker(new URL("../workers/solve.worker.ts", import.meta.url), { type: "module" }),
      });
      await useCase.execute(bundle.input, controller.signal);
    } catch (err) {
      // If bundle loading failed before startRun(), bubble up so the UI can show the error.
      if (!unsub) throw err;
    } finally {
      unsub?.();
      abortRef.current = null;
    }
  }, []);

  const run = useCallback(() => start("run"), [start]);
  const resume = useCallback(() => start("resume"), [start]);
  const cancel = useCallback(() => abortRef.current?.abort(), []);

  return { run, resume, cancel, runDemo };
}

/** Decode an uploaded file into a RasterImage via the canvas codec. */
export async function decodeFile(file: File): Promise<RasterImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new CanvasCodec().decode(bytes);
}
