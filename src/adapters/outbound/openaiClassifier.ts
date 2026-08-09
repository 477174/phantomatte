// ColorClassifierPort via OpenAI Responses API (browser). Shapes verified from
// openai@7.4.0 .d.ts (W-A): response.output: ResponseOutputItem[], tool item has
// { type:'function_call', name, arguments:string }. Wraps -> ClassificationError.

import type OpenAI from "openai";
import { ClassificationError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import { DEVELOPER_PROMPT, TOOL_NAME } from "@/domain/prompts.ts";
import type { ClassificationResult, ColorClassifierPort, ImageCodecPort } from "@/application/ports.ts";
import { toDataUri } from "./canvasCodec.ts";
import { withRetry } from "./retry.ts";

// Frozen tool schema — verbatim from openai_classifier.py._TOOL_SCHEMA.
export const TOOL_SCHEMA = {
  type: "function",
  name: TOOL_NAME,
  description: "Return the predominant color in the image and if it's a graphic design or not",
  strict: true,
  parameters: {
    type: "object",
    properties: {
      justificative_for_color_name: { type: "string", description: "A short justificative explaining why the color was classified as predominant" },
      color_name: { type: "string", description: "The name of the predominant color, in English, simple and short" },
      justificative_for_is_graphic_design: { type: "string", description: "A short justificative explaining why the image was classified as a graphic design or not" },
      is_graphic_design: { type: "boolean", description: "Indicates if the image is a graphic design or not" },
      justificative_for_is_background_a_solid_color: { type: "string", description: "A short justificative explaining why the background was classified as solid color or not" },
      is_background_a_solid_color: { type: "boolean", description: "Indicates if the background of the image is a solid color or not" },
      justificative_for_has_translucid_object: { type: "string", description: "A short justificative explaining why the image was classified as having translucid objects or not" },
      has_translucid_object: { type: "boolean", description: "Indicates if the image contains any translucid or semi-transparent object" },
    },
    required: [
      "justificative_for_color_name", "color_name", "is_graphic_design", "justificative_for_is_graphic_design",
      "is_background_a_solid_color", "justificative_for_is_background_a_solid_color",
      "has_translucid_object", "justificative_for_has_translucid_object",
    ],
    additionalProperties: false,
  },
} as const;

export class OpenAIColorClassifier implements ColorClassifierPort {
  lastRawArguments: unknown = null;
  constructor(
    private readonly client: OpenAI,
    private readonly codec: ImageCodecPort,
    private readonly model: string,
    private readonly imageDetail: "high" | "low" | "auto" = "high",
    private readonly retryBudget = 3,
  ) {}

  async classify(image: RasterImage, signal?: AbortSignal): Promise<ClassificationResult> {
    let response: Awaited<ReturnType<OpenAI["responses"]["create"]>>;
    try {
      const dataUri = await toDataUri(this.codec, image);
      response = await withRetry(
        () =>
          this.client.responses.create(
            {
              model: this.model,
              instructions: DEVELOPER_PROMPT,
              input: [
                { role: "user", content: [{ type: "input_image", image_url: dataUri, detail: this.imageDetail }] },
              ],
              tools: [TOOL_SCHEMA] as unknown as Parameters<OpenAI["responses"]["create"]>[0]["tools"],
              tool_choice: { type: "function", name: TOOL_NAME },
            },
            { signal },
          ),
        { budget: this.retryBudget, signal },
      );
    } catch (err) {
      throw new ClassificationError(`OpenAI call failed: ${(err as Error).message}`);
    }

    const output = (response as unknown as { output?: Array<Record<string, unknown>> }).output ?? [];
    const call = output.find((it) => it.type === "function_call" && it.name === TOOL_NAME);
    if (!call) throw new ClassificationError("OpenAI did not return the required function call");

    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(String(call.arguments));
    } catch (err) {
      throw new ClassificationError(`could not parse tool arguments: ${(err as Error).message}`);
    }
    this.lastRawArguments = raw;

    const u = (response as unknown as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
    return {
      colorName: String(raw.color_name ?? "").trim().toLowerCase(),
      isGraphicDesign: Boolean(raw.is_graphic_design),
      isBackgroundASolidColor: Boolean(raw.is_background_a_solid_color),
      hasTranslucidObject: Boolean(raw.has_translucid_object),
      rawArguments: raw,
      prompt: DEVELOPER_PROMPT,
      model: this.model,
      usage: { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0 },
    };
  }
}
