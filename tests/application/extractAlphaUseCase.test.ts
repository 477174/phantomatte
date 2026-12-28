import { describe, it, expect, vi } from "vitest";
import { ExtractAlphaUseCase } from "@/application/extractAlphaUseCase.ts";
import { defaultSettings, type PipelineSettings } from "@/application/settings.ts";
import { EventBus } from "@/events/eventBus.ts";
import type { PipelineEvent } from "@/events/events.ts";
import {
  DeterministicEditor,
  FixedClock,
  InlineSolver,
  MemorySink,
  ScriptedClassifier,
} from "@/testing/fakes.ts";
import type { ColorClassification, RasterImage } from "@/domain/models.ts";
import type { ClassificationResult, ColorClassifierPort, ImageEditorPort } from "@/application/ports.ts";
import { CancelledError } from "@/domain/errors.ts";

function truthRaster(h = 24, w = 24): RasterImage {
  const data = new Uint8Array(h * w * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      data[i * 4] = Math.round((x / w) * 255);
      data[i * 4 + 1] = Math.round((y / h) * 255);
      data[i * 4 + 2] = 128;
      const inner = x > 6 && x < 18 && y > 6 && y < 18;
      data[i * 4 + 3] = inner ? Math.round(((x - 6) / 12) * 255) : 0;
    }
  return { width: w, height: h, channels: 4, data };
}

function clf(o: Partial<ColorClassification> = {}): ColorClassification {
  return { colorName: "azul", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false, ...o };
}

function wire(settings: PipelineSettings, classification = clf(), editor?: ImageEditorPort) {
  const bus = new EventBus();
  const events: PipelineEvent[] = [];
  bus.on("*", (e) => events.push(e));
  const sink = new MemorySink();
  const uc = new ExtractAlphaUseCase(
    new ScriptedClassifier(classification),
    editor ?? new DeterministicEditor(),
    new InlineSolver(),
    settings,
    bus,
    new FixedClock(),
    sink,
  );
  return { uc, events, sink };
}

describe("ExtractAlphaUseCase", () => {
  it("Branch A (design+non-solid): no pre-whiten, 4 recolors, is_design=false", async () => {
    const { uc, events, sink } = wire(defaultSettings(), clf({ isGraphicDesign: true, isBackgroundASolidColor: false }));
    await uc.execute(truthRaster());
    expect(events.find((e) => e.type === "BranchSelected" && e.branch === "A")).toBeTruthy();
    expect(events.some((e) => e.type === "PreWhitenStarted")).toBe(false);
    expect(events.filter((e) => e.type === "RecolorCompleted")).toHaveLength(4);
    expect(sink.imageCalls.some((k) => k === "pre_whitened")).toBe(false);
  });

  it("Branch B: pre-whitens, predominant=branco, is_design=true", async () => {
    const { uc, events } = wire(defaultSettings(), clf({ isGraphicDesign: false, isBackgroundASolidColor: true }));
    await uc.execute(truthRaster());
    const branch = events.find((e) => e.type === "BranchSelected");
    expect(branch && branch.type === "BranchSelected" && branch.branch).toBe("B");
    expect(events.some((e) => e.type === "PreWhitenCompleted")).toBe(true);
    expect(branch && branch.type === "BranchSelected" && branch.effectiveColor).toBe("branco");
  });

  it("emits the full event sequence in order", async () => {
    const { uc, events } = wire(defaultSettings(), clf({ isGraphicDesign: false, isBackgroundASolidColor: true }));
    await uc.execute(truthRaster());
    const types: string[] = events.map((e) => e.type);
    const idx = (t: string) => types.indexOf(t);
    expect(idx("PipelineStarted")).toBeLessThan(idx("ClassificationCompleted"));
    expect(idx("ClassificationCompleted")).toBeLessThan(idx("BranchSelected"));
    expect(idx("BranchSelected")).toBeLessThan(idx("PreWhitenCompleted"));
    expect(idx("PreWhitenCompleted")).toBeLessThan(idx("SolveStarted"));
    expect(idx("SolveStarted")).toBeLessThan(idx("SolveCompleted"));
    expect(idx("SolveCompleted")).toBeLessThan(idx("PipelineCompleted"));
    expect(types.filter((t) => t === "RecolorStarted")).toHaveLength(4);
  });

  it("pinned classification skips the classifier call", async () => {
    const s = defaultSettings();
    s.overrides.classification = { colorName: "red", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false };
    const spy: ColorClassifierPort = { classify: vi.fn(async (): Promise<ClassificationResult> => { throw new Error("should not be called"); }) };
    const bus = new EventBus();
    const events: PipelineEvent[] = [];
    bus.on("*", (e) => events.push(e));
    const uc = new ExtractAlphaUseCase(spy, new DeterministicEditor(), new InlineSolver(), s, bus, new FixedClock(), new MemorySink());
    await uc.execute(truthRaster());
    expect(spy.classify).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === "ClassificationStarted")).toBe(false);
  });

  it("resume reuses completed AI stages instead of re-billing them", async () => {
    const s = defaultSettings();
    // spy editor that throws if any AI call is made
    const editor: ImageEditorPort = {
      preWhiten: vi.fn(async () => { throw new Error("preWhiten should NOT be called on resume"); }),
      recolor: vi.fn(async () => { throw new Error("recolor should NOT be called on resume"); }),
    };
    const classifier: ColorClassifierPort = { classify: vi.fn(async (): Promise<ClassificationResult> => { throw new Error("classify should NOT be called on resume"); }) };
    const bus = new EventBus();
    const events: PipelineEvent[] = [];
    bus.on("*", (e) => events.push(e));
    const uc = new ExtractAlphaUseCase(classifier, editor, new InlineSolver(), s, bus, new FixedClock(), new MemorySink());

    const img = truthRaster();
    const targets = s.colorTargets;
    const resume = {
      classification: clf({ isGraphicDesign: false, isBackgroundASolidColor: true }),
      preWhiten: { image: img, prompt: "cached-prewhiten" },
      variants: targets.map((t) => ({ target: t, image: img, prompt: `cached-${t.key}` })),
    };
    await uc.execute(img, undefined, resume);

    expect(classifier.classify).not.toHaveBeenCalled();
    expect(editor.preWhiten).not.toHaveBeenCalled();
    expect(editor.recolor).not.toHaveBeenCalled();
    // all 4 recolors + prewhiten re-emitted from cache, and the solve still runs
    expect(events.filter((e) => e.type === "RecolorCompleted")).toHaveLength(4);
    expect(events.some((e) => e.type === "PreWhitenCompleted")).toBe(true);
    expect(events.some((e) => e.type === "CallUsage")).toBe(false); // nothing re-billed
    expect(events.some((e) => e.type === "PipelineCompleted")).toBe(true);
  });

  it("resume only re-calls the MISSING recolor targets", async () => {
    const s = defaultSettings();
    const base = new DeterministicEditor();
    const recolorSpy = vi.fn(base.recolor.bind(base));
    const editor: ImageEditorPort = {
      preWhiten: base.preWhiten.bind(base),
      recolor: recolorSpy as ImageEditorPort["recolor"],
    };
    const bus = new EventBus();
    const events: PipelineEvent[] = [];
    bus.on("*", (e) => events.push(e));
    const uc = new ExtractAlphaUseCase(new ScriptedClassifier(clf({ isGraphicDesign: false, isBackgroundASolidColor: true })), editor, new InlineSolver(), s, bus, new FixedClock(), new MemorySink());

    const img = truthRaster();
    // only the first 2 of 4 targets were done before interruption
    const done = s.colorTargets.slice(0, 2).map((t) => ({ target: t, image: img, prompt: `cached-${t.key}` }));
    await uc.execute(img, undefined, { classification: clf({ isGraphicDesign: false, isBackgroundASolidColor: true }), preWhiten: { image: img, prompt: "pw" }, variants: done });

    expect(recolorSpy).toHaveBeenCalledTimes(2); // only the 2 remaining
    expect(events.filter((e) => e.type === "RecolorCompleted")).toHaveLength(4); // all 4 present
  });

  it("disabled previews are not emitted", async () => {
    const s = defaultSettings();
    s.previews = { checker: false, blue: false, fitError: false };
    const { uc, events } = wire(s);
    await uc.execute(truthRaster());
    expect(events.some((e) => e.type === "PreviewRendered")).toBe(false);
  });

  it("edited color targets flow into recolor calls", async () => {
    const s = defaultSettings();
    s.overrides.colorTargets = [
      { key: "a", hex: "#111111" }, { key: "b", hex: "#222222" },
      { key: "c", hex: "#333333" }, { key: "d", hex: "#444444" },
    ];
    const { uc, events } = wire(s);
    await uc.execute(truthRaster());
    const keys = events.filter((e) => e.type === "RecolorCompleted").map((e) => e.type === "RecolorCompleted" && e.target.key);
    expect(keys).toEqual(["a", "b", "c", "d"]);
  });

  it("recovers a known alpha (round-trip invariant)", async () => {
    const { uc, events } = wire(defaultSettings(), clf({ isGraphicDesign: true, isBackgroundASolidColor: false }));
    const truth = truthRaster(32, 32);
    await uc.execute(truth);
    const done = events.find((e) => e.type === "PipelineCompleted");
    expect(done && done.type === "PipelineCompleted").toBeTruthy();
    if (done && done.type === "PipelineCompleted") {
      const alpha = done.result.alpha.data;
      let mae = 0, n = 0;
      for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) {
        const i = y * 32 + x;
        mae += Math.abs(alpha[i * 3] / 255 - truth.data[i * 4 + 3] / 255); n++;
      }
      expect(mae / n).toBeLessThan(0.08);
    }
  });

  it("cancellation mid-run emits PipelineCancelled, not PipelineFailed", async () => {
    const controller = new AbortController();
    // editor that aborts after the first recolor
    let recolors = 0;
    const editor = new DeterministicEditor();
    const wrapped: ImageEditorPort = {
      preWhiten: editor.preWhiten.bind(editor),
      recolor: async (img, opts, signal) => {
        recolors++;
        if (recolors === 2) controller.abort();
        return editor.recolor(img, opts, signal);
      },
    };
    const { uc, events } = wire(defaultSettings(), clf({ isGraphicDesign: true, isBackgroundASolidColor: false }), wrapped);
    await expect(uc.execute(truthRaster(), controller.signal)).rejects.toBeInstanceOf(CancelledError);
    expect(events.some((e) => e.type === "PipelineCancelled")).toBe(true);
    expect(events.some((e) => e.type === "PipelineFailed")).toBe(false);
    expect(recolors).toBeLessThan(4); // stopped early
  });

  it("a port throw emits PipelineFailed", async () => {
    const editor: ImageEditorPort = {
      preWhiten: async () => { throw new Error("boom"); },
      recolor: async () => { throw new Error("boom"); },
    };
    const { uc, events } = wire(defaultSettings(), clf({ isGraphicDesign: false, isBackgroundASolidColor: true }), editor);
    await expect(uc.execute(truthRaster())).rejects.toThrow();
    expect(events.some((e) => e.type === "PipelineFailed")).toBe(true);
  });

  it("aligns mismatched variant dimensions to the first variant before solving", async () => {
    const base = new DeterministicEditor();
    let call = 0;
    const editor: ImageEditorPort = {
      preWhiten: base.preWhiten.bind(base),
      recolor: async (img, opts, signal) => {
        call++;
        const res = await base.recolor(img, opts, signal);
        if (call === 2) {
          const w = 22, h = 20;
          const data = new Uint8Array(w * h * 3).fill(180);
          return { ...res, image: { width: w, height: h, channels: 3, data } };
        }
        return res;
      },
    };
    const { uc } = wire(defaultSettings(), clf({ isGraphicDesign: true, isBackgroundASolidColor: false }), editor);
    const out = await uc.execute(truthRaster(24, 24));
    expect(out.rgba.width).toBe(24);
    expect(out.rgba.height).toBe(24);
    expect(out.alpha.width).toBe(24);
    expect(out.alpha.height).toBe(24);
  });
});
