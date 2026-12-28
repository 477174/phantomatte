// PredominantColorPort via OpenAI Responses API (browser).
// Natural-language predominant color naming only; boolean flags are handled
// separately by dedicated System-One decision models (Gemini Decision 2 / Jev).

import type OpenAI from "openai";
import { ClassificationError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import { PREDOMINANT_COLOR_PROMPT, TOOL_NAME } from "@/domain/prompts.ts";
import type { ImageCodecPort, PredominantColorPort, PredominantColorResult } from "@/application/ports.ts";
import { toDataUri } from "./canvasCodec.ts";
import { withRetry } from "./retry.ts";

export const TOOL_SCHEMA = {
  type: "function",
  name: TOOL_NAME,
  description: "Return the predominant color perceived by a human in the image",
  strict: true,
  parameters: {
    type: "object",
    properties: {
      justificative_for_color_name: {
        type: "string",
        description: "A short justificative explaining why the color was classified as predominant",
      },
      color_name: {
        type: "string",
        description: "The name of the predominant color, in English, simple and short",
      },
    },
    required: ["justificative_for_color_name", "color_name"],
    additionalProperties: false,
  },
} as const;

export class OpenAIPredominantColor implements PredominantColorPort {
  lastRawArguments: unknown = null;

  constructor(
    private readonly client: OpenAI,
    private readonly codec: ImageCodecPort,
    private readonly model = "gpt-5-nano",
    private readonly imageDetail: "high" | "low" | "auto" = "high",
    private readonly retryBudget = 3,
  ) {}

  async identifyColor(image: RasterImage, signal?: AbortSignal): Promise<PredominantColorResult> {
    let response: Awaited<ReturnType<OpenAI["responses"]["create"]>>;
    try {
      const dataUri = await toDataUri(this.codec, image);
      response = await withRetry(
        () =>
          this.client.responses.create(
            {
              model: this.model,
              instructions: PREDOMINANT_COLOR_PROMPT,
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

    const colorName = String(raw.color_name ?? "").trim().toLowerCase();
    if (!colorName) {
      throw new ClassificationError("OpenAI did not return a non-empty color_name");
    }
    this.lastRawArguments = raw;

    const u = (response as unknown as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
    return {
      colorName,
      justificative: typeof raw.justificative_for_color_name === "string" ? raw.justificative_for_color_name : undefined,
      rawArguments: raw,
      prompt: PREDOMINANT_COLOR_PROMPT,
      provider: "openai",
      model: this.model,
      usage: { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0 },
    };
  }
}
