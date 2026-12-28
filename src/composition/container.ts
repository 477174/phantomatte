// Composition root — the only place adapters are wired to the core. Lazy-loads
// the vendor SDKs (W-2) so the landing page bundle excludes them.

import { ExtractAlphaUseCase } from "@/application/extractAlphaUseCase.ts";
import type { PipelineSettings } from "@/application/settings.ts";
import type {
  ArtifactSinkPort,
  ClockPort,
  ColorClassifierPort,
  ImageCodecPort,
  ImageEditorPort,
  ImageFlagsDecisionPort,
  PredominantColorPort,
  SolvePort,
} from "@/application/ports.ts";
import { EventBus, type EventBusPort } from "@/events/eventBus.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import { SystemClock } from "@/adapters/outbound/systemClock.ts";
import { WorkerSolveClient } from "@/adapters/outbound/workerSolveClient.ts";
import { IndexedDbSink } from "@/adapters/outbound/indexedDbSink.ts";
import { DemoColorClassifier, DemoImageEditor, type LoadedDemoBundle } from "@/adapters/outbound/demoProvider.ts";
import { DeterministicEditor, InlineSolver, MemorySink, ScriptedClassifier } from "@/testing/fakes.ts";

export interface Keys {
  openai?: string;
  gemini: string;
  typesafe?: string;
}

export interface ContainerOptions {
  provider?: "live" | "fake" | "demo";
  keys?: Keys;
  settings: PipelineSettings;
  bus?: EventBusPort;
  clock?: ClockPort;
  sink?: ArtifactSinkPort;
  openaiModel?: string;
  colorModel?: string;
  decisionModel?: string;
  geminiModel?: string;
  demoBundle?: LoadedDemoBundle;
  demoStepDelayMs?: number;
  fetchFn?: typeof fetch;
  /** injected for tests/UI; defaults to a real worker via import.meta.url */
  makeWorker?: () => Worker;
}

export interface Container {
  useCase: ExtractAlphaUseCase;
  bus: EventBusPort;
  codec: ImageCodecPort;
}

/** Build the wired use case. Real providers are dynamically imported (W-2). */
export async function buildContainer(opts: ContainerOptions): Promise<Container> {
  const bus = opts.bus ?? new EventBus();
  const clock = opts.clock ?? new SystemClock();
  const codec: ImageCodecPort = new CanvasCodec();
  const retryBudget = opts.settings.overrides.retryBudget ?? 3;

  let classifier: ColorClassifierPort;
  let editor: ImageEditorPort;
  let solver: SolvePort;
  let sink: ArtifactSinkPort;

  if (opts.provider === "fake") {
    classifier = new ScriptedClassifier({
      colorName: "azul",
      isGraphicDesign: true,
      isBackgroundASolidColor: false,
      hasTranslucidObject: false,
    });
    editor = new DeterministicEditor();
    solver = new InlineSolver();
    sink = opts.sink ?? new MemorySink();
  } else if (opts.provider === "demo") {
    if (!opts.demoBundle) {
      throw new Error("demo provider requires a loaded demoBundle");
    }
    const stepDelay = opts.demoStepDelayMs ?? 0;
    classifier = new DemoColorClassifier(opts.demoBundle, stepDelay);
    editor = new DemoImageEditor(opts.demoBundle, stepDelay);
    solver = new WorkerSolveClient(
      opts.makeWorker ?? (() => new Worker(new URL("../workers/solve.worker.ts", import.meta.url), { type: "module" })),
    );
    sink = opts.sink ?? new MemorySink();
  } else {
    const colorProvider = opts.settings.providers?.colorNamer ?? "gemini";
    const decisionProvider = opts.settings.providers?.flagDecider ?? "gemini-decision";

    if (!opts.keys?.gemini) {
      throw new Error("live provider requires a Gemini API key");
    }
    if (colorProvider === "openai" && !opts.keys.openai) {
      throw new Error("OpenAI color naming requires an OpenAI API key");
    }
    if (decisionProvider === "typesafe-jev" && !opts.keys.typesafe) {
      throw new Error("TypeSafe Jev flag decisions require a TypeSafe API key");
    }

    const [{ GoogleGenAI }, { GeminiImageEditor }, { CompositeImageClassifier }] = await Promise.all([
      import("@google/genai"),
      import("@/adapters/outbound/geminiEditor.ts"),
      import("@/adapters/outbound/compositeClassifier.ts"),
    ]);
    const geminiClient = new GoogleGenAI({ apiKey: opts.keys.gemini });

    const colorModel =
      opts.colorModel ??
      opts.openaiModel ??
      (colorProvider === "openai" ? "gpt-5-nano" : "gemini-3.5-flash-lite");

    let colorNamer: PredominantColorPort;
    if (colorProvider === "openai") {
      const [{ default: OpenAI }, { OpenAIPredominantColor }] = await Promise.all([
        import("openai"),
        import("@/adapters/outbound/openaiClassifier.ts"),
      ]);
      const openaiClient = new OpenAI({ apiKey: opts.keys.openai!, dangerouslyAllowBrowser: true });
      colorNamer = new OpenAIPredominantColor(
        openaiClient,
        codec,
        colorModel,
        opts.settings.overrides.imageDetail ?? "high",
        retryBudget,
      );
    } else {
      const { GeminiPredominantColor } = await import("@/adapters/outbound/geminiColorNamer.ts");
      colorNamer = new GeminiPredominantColor(geminiClient, codec, colorModel, retryBudget);
    }

    const decisionModel =
      opts.decisionModel ??
      (decisionProvider === "typesafe-jev" ? "jev-1.16.0" : "gemini-decision-2");

    let flagDecider: ImageFlagsDecisionPort;
    if (decisionProvider === "typesafe-jev") {
      const { JevFlagDecider } = await import("@/adapters/outbound/jevDecision.ts");
      flagDecider = new JevFlagDecider(opts.keys.typesafe!, codec, decisionModel, retryBudget, opts.fetchFn);
    } else {
      const { GeminiDecisionFlagDecider } = await import("@/adapters/outbound/geminiDecision.ts");
      flagDecider = new GeminiDecisionFlagDecider(opts.keys.gemini, codec, decisionModel, retryBudget, opts.fetchFn);
    }

    classifier = new CompositeImageClassifier(colorNamer, flagDecider);
    editor = new GeminiImageEditor(geminiClient, codec, opts.geminiModel ?? "gemini-3.1-flash-image", retryBudget);
    solver = new WorkerSolveClient(
      opts.makeWorker ?? (() => new Worker(new URL("../workers/solve.worker.ts", import.meta.url), { type: "module" })),
    );
    sink = opts.sink ?? new IndexedDbSink(clock.newRunId(), opts.settings.runHistoryCap);
  }

  const useCase = new ExtractAlphaUseCase(classifier, editor, solver, opts.settings, bus, clock, sink);
  return { useCase, bus, codec };
}
