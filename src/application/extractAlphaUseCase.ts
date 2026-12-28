// ExtractAlphaUseCase — event-emitting orchestration. Depends only on ports +
// pure domain. Mirrors phantomatte use_cases.ExtractAlphaUseCase, adapted async
// with events, flow-builder overrides, and cancellation.

import { CancelledError } from "@/domain/errors.ts";
import { nearestResizeRgb } from "@/domain/color.ts";
import type { ColorClassification, ColorTarget, ExtractionResult, RasterImage, SolveOutput } from "@/domain/models.ts";
import { decideBranch } from "@/domain/pipeline.ts";
import * as compositing from "@/domain/compositing.ts";
import { costOf, type ProviderId } from "@/domain/pricing.ts";
import type { EventBusPort } from "@/events/eventBus.ts";
import type { Stage } from "@/events/events.ts";
import {
  classificationFullyPinned,
  effectiveTargets,
  type PipelineSettings,
} from "./settings.ts";
import type {
  ArtifactSinkPort,
  ClockPort,
  ColorClassifierPort,
  ImageEditorPort,
  SolvePort,
} from "./ports.ts";

function rgbaToRaster(out: SolveOutput): RasterImage {
  return { width: out.width, height: out.height, channels: 4, data: out.rgba8 };
}
function grayToRaster(data: Uint8Array, w: number, h: number): RasterImage {
  // store single-channel as RGB (expand) so codec can encode; alpha map is L.
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { rgb[i * 3] = data[i]; rgb[i * 3 + 1] = data[i]; rgb[i * 3 + 2] = data[i]; }
  return { width: w, height: h, channels: 3, data: rgb };
}
function rgbToRaster(data: Uint8Array, w: number, h: number): RasterImage {
  return { width: w, height: h, channels: 3, data };
}

/**
 * Artifacts recovered from a persisted/interrupted session. When present, each
 * already-completed AI stage is REUSED (re-emitted) instead of re-called, so
 * Resume never re-bills OpenAI/Gemini for work that already succeeded. The
 * cheap local stages (branch decision, solve, previews) always recompute.
 */
export interface ResumeState {
  classification?: ColorClassification & { rawArguments?: unknown; prompt?: string };
  preWhiten?: { image: RasterImage; prompt: string };
  variants?: Array<{ target: ColorTarget; image: RasterImage; prompt: string }>;
}

export class ExtractAlphaUseCase {
  constructor(
    private readonly classifier: ColorClassifierPort,
    private readonly editor: ImageEditorPort,
    private readonly solver: SolvePort,
    private readonly settings: PipelineSettings,
    private readonly bus: EventBusPort,
    private readonly clock: ClockPort,
    private readonly sink: ArtifactSinkPort,
  ) {}

  async execute(image: RasterImage, signal?: AbortSignal, resume?: ResumeState): Promise<ExtractionResult> {
    const runId = this.clock.newRunId();
    const check = (stage: Stage) => {
      if (signal?.aborted) {
        this.bus.emit({ type: "PipelineCancelled", runId, stage });
        throw new CancelledError(`cancelled at ${stage}`);
      }
    };

    this.bus.emit({ type: "PipelineStarted", runId, imageId: this.clock.nowUtcStamp() });
    try {
      // 1. classification (reuse from resume → pin → or call)
      check("classification");
      const clf = resume?.classification
        ? this.reuseClassification(resume.classification, runId)
        : await this.resolveClassification(image, runId, signal);

      // 2. branch
      check("branch");
      const decision = decideBranch(clf, this.settings.overrides.forceBranch ?? "auto");
      this.bus.emit({
        type: "BranchSelected",
        runId,
        branch: decision.branch,
        effectiveColor: decision.predominantColor,
        isDesign: decision.isDesign,
        reason: decision.reason,
      });

      // 3. source (branch B pre-whitens) — reuse a prior pre-whiten if resuming
      let source = image;
      if (decision.source === "prewhiten") {
        if (resume?.preWhiten) {
          this.bus.emit({ type: "PreWhitenCompleted", runId, image: resume.preWhiten.image, prompt: resume.preWhiten.prompt });
          source = resume.preWhiten.image;
        } else {
        check("prewhiten");
        this.bus.emit({ type: "PreWhitenStarted", runId, prompt: "" });
        const pw = await this.editor.preWhiten(
          image,
          {
            hasTranslucidObject: clf.hasTranslucidObject,
            isGraphicDesign: clf.isGraphicDesign,
            promptOverride: {
              preWhiten: this.settings.overrides.prompts?.preWhiten,
              translucidness: this.settings.overrides.prompts?.translucidness,
            },
          },
          signal,
        );
        await this.sink.recordJson("pre_whitening", { prompt: pw.prompt, model: pw.model });
        await this.sink.recordImage("pre_whitened", pw.image);
        this.emitUsage(runId, "gemini", pw.model, "pre_whiten", pw.usage);
        this.bus.emit({ type: "PreWhitenCompleted", runId, image: pw.image, prompt: pw.prompt });
        source = pw.image;
        }
      }

      // 4. recolor each target
      const targets = effectiveTargets(this.settings);
      const variants: RasterImage[] = [];
      const keys: string[] = [];
      const resumeByKey = new Map((resume?.variants ?? []).map((v) => [v.target.key, v] as const));
      for (const target of targets) {
        const done = resumeByKey.get(target.key);
        if (done) {
          // already recolored in a prior session — reuse, don't re-bill
          variants.push(done.image);
          keys.push(target.key);
          this.bus.emit({ type: "RecolorCompleted", runId, target, image: done.image, prompt: done.prompt });
          continue;
        }
        check("recolor");
        this.bus.emit({ type: "RecolorStarted", runId, target });
        const rc = await this.editor.recolor(
          source,
          {
            predominantColor: decision.predominantColor,
            target,
            isDesign: decision.isDesign,
            promptOverride: decision.isDesign
              ? this.settings.overrides.prompts?.designRecolor
              : this.settings.overrides.prompts?.recolor,
          },
          signal,
        );
        variants.push(rc.image);
        keys.push(rc.colorKey);
        await this.sink.recordJson(`recolor.${rc.colorKey}`, { prompt: rc.prompt, model: rc.model, hex: rc.colorHex });
        await this.sink.recordImage(`recolor.${rc.colorKey}`, rc.image);
        this.emitUsage(runId, "gemini", rc.model, `recolor.${rc.colorKey}`, rc.usage);
        this.bus.emit({ type: "RecolorCompleted", runId, target, image: rc.image, prompt: rc.prompt });
      }

      // 5. solve (worker)
      check("solve");
      this.bus.emit({ type: "SolveStarted", runId });
      const { width, height } = variants[0];
      const bands = variants.map((v) => {
        const rgb = toRgbBands(v);
        return v.width === width && v.height === height
          ? rgb
          : nearestResizeRgb(rgb, v.width, v.height, width, height);
      });
      const solved = await this.solver.solve(
        bands,
        width,
        height,
        keys,
        (fraction) => this.bus.emit({ type: "SolveProgress", runId, fraction }),
        signal,
      );
      this.bus.emit({ type: "SolveCompleted", runId, solveOutput: solved });
      await this.sink.recordJson("solve", { estimatedBackgrounds: solved.estimatedBackgrounds });

      // 6. previews (gated)
      check("previews");
      const { previews } = this.settings;
      let checker: RasterImage | null = null;
      let blue: RasterImage | null = null;
      let fitError: RasterImage | null = null;
      if (previews.checker) {
        const px = compositing.renderCheckerPreview(solved.rgba8, height, width);
        checker = rgbToRaster(px, width, height);
        this.bus.emit({ type: "PreviewRendered", runId, kind: "checker", image: checker });
      }
      if (previews.blue) {
        const px = compositing.renderBluePreview(solved.rgba8, height, width);
        blue = rgbToRaster(px, width, height);
        this.bus.emit({ type: "PreviewRendered", runId, kind: "blue", image: blue });
      }
      if (previews.fitError) {
        const px = compositing.renderFitErrorMap(solved.residual);
        fitError = grayToRaster(px, width, height);
        this.bus.emit({ type: "PreviewRendered", runId, kind: "fitError", image: fitError });
      }

      const result: ExtractionResult = {
        rgba: rgbaToRaster(solved),
        alpha: grayToRaster(solved.alpha, width, height),
        estimatedBackgrounds: solved.estimatedBackgrounds,
        classification: clf,
        checkerPreview: checker,
        bluePreview: blue,
        fitErrorMap: fitError,
      };
      this.bus.emit({ type: "PipelineCompleted", runId, result });
      return result;
    } catch (err) {
      if (err instanceof CancelledError) throw err; // already emitted PipelineCancelled
      const stage = (err as { stage?: Stage }).stage ?? "solve";
      this.bus.emit({ type: "PipelineFailed", runId, stage, error: (err as Error).message });
      throw err;
    }
  }

  /** Re-emit a cached classification (from a resumed session) without an API call. */
  private reuseClassification(
    cached: ColorClassification & { rawArguments?: unknown; prompt?: string },
    runId: string,
  ): ColorClassification {
    const clf: ColorClassification = {
      colorName: cached.colorName,
      isGraphicDesign: cached.isGraphicDesign,
      isBackgroundASolidColor: cached.isBackgroundASolidColor,
      hasTranslucidObject: cached.hasTranslucidObject,
    };
    this.bus.emit({
      type: "ClassificationCompleted",
      runId,
      classification: clf,
      rawArguments: cached.rawArguments ?? { resumed: true },
      prompt: cached.prompt ?? "(resumed from a prior session — OpenAI call skipped)",
    });
    return clf;
  }

  private async resolveClassification(
    image: RasterImage,
    runId: string,
    signal?: AbortSignal,
  ): Promise<ColorClassification> {
    const o = this.settings.overrides;
    if (classificationFullyPinned(o)) {
      const pinned: ColorClassification = o.classification;
      this.bus.emit({
        type: "ClassificationCompleted",
        runId,
        classification: pinned,
        rawArguments: { pinned: true },
        prompt: "(classification pinned in flow-builder — OpenAI call skipped)",
      });
      await this.sink.recordJson("classification", pinned);
      return pinned;
    }
    this.bus.emit({ type: "ClassificationStarted", runId });
    const res = await this.classifier.classify(image, signal, o.classification);
    if (res.calls && res.calls.length > 0) {
      for (const c of res.calls) {
        this.emitUsage(runId, c.provider, c.model, c.call, c.usage);
      }
    } else {
      this.emitUsage(runId, res.provider ?? "openai", res.model, "classify", res.usage);
    }
    // apply partial pins on top of the model result
    const merged: ColorClassification = {
      colorName: o.classification?.colorName ?? res.colorName,
      isGraphicDesign: o.classification?.isGraphicDesign ?? res.isGraphicDesign,
      isBackgroundASolidColor: o.classification?.isBackgroundASolidColor ?? res.isBackgroundASolidColor,
      hasTranslucidObject: o.classification?.hasTranslucidObject ?? res.hasTranslucidObject,
    };
    this.bus.emit({
      type: "ClassificationCompleted",
      runId,
      classification: merged,
      rawArguments: res.rawArguments,
      prompt: res.prompt,
    });
    await this.sink.recordJson("classification", merged);
    return merged;
  }

  private emitUsage(
    runId: string,
    provider: ProviderId,
    model: string,
    call: string,
    usage?: { inputTokens: number; outputTokens: number; images?: number },
  ): void {
    if (!usage) return;
    this.bus.emit({
      type: "CallUsage",
      runId,
      usage: {
        provider,
        model,
        call,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        images: usage.images,
        costUsd: costOf(model, usage),
      },
    });
  }
}

/** Extract an RGB band buffer from a RasterImage (dropping alpha). */
function toRgbBands(img: RasterImage): Uint8Array {
  if (img.channels === 3) return img.data;
  const rgb = new Uint8Array(img.width * img.height * 3);
  for (let i = 0; i < img.width * img.height; i++) {
    rgb[i * 3] = img.data[i * 4];
    rgb[i * 3 + 1] = img.data[i * 4 + 1];
    rgb[i * 3 + 2] = img.data[i * 4 + 2];
  }
  return rgb;
}
