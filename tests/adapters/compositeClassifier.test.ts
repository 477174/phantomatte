import { describe, it, expect, vi } from "vitest";
import { CompositeImageClassifier } from "@/adapters/outbound/compositeClassifier.ts";
import type { ImageFlagsDecisionPort, PredominantColorPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";

const img: RasterImage = { width: 8, height: 8, channels: 4, data: new Uint8Array(8 * 8 * 4) };

function makePorts() {
  const colorNamer: PredominantColorPort = {
    identifyColor: vi.fn(async () => ({
      colorName: "beige",
      justificative: "studio backdrop",
      rawArguments: { color_name: "beige" },
      prompt: "color prompt",
      provider: "gemini" as const,
      model: "gemini-3.5-flash-lite",
      usage: { inputTokens: 200, outputTokens: 15 },
    })),
  };
  const flagDecider: ImageFlagsDecisionPort = {
    decideFlags: vi.fn(async () => ({
      isGraphicDesign: false,
      isBackgroundASolidColor: false,
      hasTranslucidObject: true,
      decisions: {
        is_graphic_design: { value: false, probability: 0.05 },
        is_background_a_solid_color: { value: false, probability: 0.12 },
        has_translucid_object: { value: true, probability: 0.96 },
      },
      rawResponse: { ok: true },
      prompt: "flags prompt",
      provider: "typesafe" as const,
      model: "jev-1.16.0",
      usage: { inputTokens: 300, outputTokens: 0 },
    })),
  };
  return { colorNamer, flagDecider };
}

describe("CompositeImageClassifier", () => {
  it("runs both ports in parallel and emits split classify.color and classify.flags sub-calls", async () => {
    const { colorNamer, flagDecider } = makePorts();
    const clf = new CompositeImageClassifier(colorNamer, flagDecider);
    const res = await clf.classify(img);

    expect(colorNamer.identifyColor).toHaveBeenCalledTimes(1);
    expect(flagDecider.decideFlags).toHaveBeenCalledTimes(1);
    expect(res.colorName).toBe("beige");
    expect(res.hasTranslucidObject).toBe(true);
    expect(res.calls).toEqual([
      { provider: "gemini", model: "gemini-3.5-flash-lite", call: "classify.color", usage: { inputTokens: 200, outputTokens: 15 } },
      { provider: "typesafe", model: "jev-1.16.0", call: "classify.flags", usage: { inputTokens: 300, outputTokens: 0 } },
    ]);
  });

  it("skips colorNamer when colorName is pinned", async () => {
    const { colorNamer, flagDecider } = makePorts();
    const clf = new CompositeImageClassifier(colorNamer, flagDecider);
    const res = await clf.classify(img, undefined, { colorName: "amber" });

    expect(colorNamer.identifyColor).not.toHaveBeenCalled();
    expect(flagDecider.decideFlags).toHaveBeenCalledTimes(1);
    expect(res.colorName).toBe("amber");
    expect(res.calls).toHaveLength(1);
    expect(res.calls?.[0].call).toBe("classify.flags");
  });

  it("skips flagDecider when all three booleans are pinned", async () => {
    const { colorNamer, flagDecider } = makePorts();
    const clf = new CompositeImageClassifier(colorNamer, flagDecider);
    const res = await clf.classify(img, undefined, {
      isGraphicDesign: true,
      isBackgroundASolidColor: false,
      hasTranslucidObject: true,
    });

    expect(colorNamer.identifyColor).toHaveBeenCalledTimes(1);
    expect(flagDecider.decideFlags).not.toHaveBeenCalled();
    expect(res.isGraphicDesign).toBe(true);
    expect(res.calls).toHaveLength(1);
    expect(res.calls?.[0].call).toBe("classify.color");
  });
});
