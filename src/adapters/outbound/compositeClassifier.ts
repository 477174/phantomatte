// CompositeImageClassifier — runs natural-language predominant color naming
// (Gemini / OpenAI) and System-One boolean decision flags (Gemini Decision 2 / Jev)
// in parallel, skipping whichever half is fully pinned by the flow-builder.

import type { ColorClassification, RasterImage } from "@/domain/models.ts";
import type {
  ClassificationResult,
  ClassificationSubCall,
  ColorClassifierPort,
  ImageFlagsDecisionPort,
  PredominantColorPort,
} from "@/application/ports.ts";

export class CompositeImageClassifier implements ColorClassifierPort {
  constructor(
    private readonly colorNamer: PredominantColorPort,
    private readonly flagDecider: ImageFlagsDecisionPort,
  ) {}

  async classify(
    image: RasterImage,
    signal?: AbortSignal,
    pinned?: Partial<ColorClassification>,
  ): Promise<ClassificationResult> {
    const needColor = pinned?.colorName === undefined;
    const needFlags =
      pinned?.isGraphicDesign === undefined ||
      pinned?.isBackgroundASolidColor === undefined ||
      pinned?.hasTranslucidObject === undefined;

    const [colorRes, flagsRes] = await Promise.all([
      needColor ? this.colorNamer.identifyColor(image, signal) : Promise.resolve(null),
      needFlags ? this.flagDecider.decideFlags(image, signal) : Promise.resolve(null),
    ]);

    const calls: ClassificationSubCall[] = [];
    if (colorRes?.usage) {
      calls.push({
        provider: colorRes.provider,
        model: colorRes.model,
        call: "classify.color",
        usage: colorRes.usage,
      });
    }
    if (flagsRes?.usage) {
      calls.push({
        provider: flagsRes.provider,
        model: flagsRes.model,
        call: "classify.flags",
        usage: flagsRes.usage,
      });
    }

    const promptParts: string[] = [];
    if (colorRes) promptParts.push(`[color · ${colorRes.model}]\n${colorRes.prompt}`);
    if (flagsRes) promptParts.push(`[flags · ${flagsRes.model}]\n${flagsRes.prompt}`);

    const modelParts: string[] = [];
    if (colorRes) modelParts.push(colorRes.model);
    if (flagsRes) modelParts.push(flagsRes.model);

    return {
      colorName: colorRes?.colorName ?? pinned?.colorName ?? "",
      isGraphicDesign: flagsRes?.isGraphicDesign ?? pinned?.isGraphicDesign ?? false,
      isBackgroundASolidColor: flagsRes?.isBackgroundASolidColor ?? pinned?.isBackgroundASolidColor ?? false,
      hasTranslucidObject: flagsRes?.hasTranslucidObject ?? pinned?.hasTranslucidObject ?? false,
      rawArguments: {
        color: colorRes?.rawArguments ?? { pinned: true },
        flags: flagsRes?.decisions ?? { pinned: true },
        rawFlags: flagsRes?.rawResponse ?? null,
      },
      prompt: promptParts.join("\n\n") || "(all classification fields pinned)",
      model: modelParts.join(" + ") || "pinned",
      calls,
    };
  }
}
