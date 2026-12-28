// PredominantColorPort via Google Gemini (gemini-3.5-flash-lite by default).
// Uses Structured Outputs (responseMimeType + responseJsonSchema) to match the
// natural-language color naming contract of OpenAIPredominantColor.

import type { GoogleGenAI } from "@google/genai";
import { ClassificationError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import { PREDOMINANT_COLOR_PROMPT } from "@/domain/prompts.ts";
import type { ImageCodecPort, PredominantColorPort, PredominantColorResult } from "@/application/ports.ts";
import { blobToBytes, bytesToBase64 } from "./blob.ts";
import { withRetry } from "./retry.ts";

export const GEMINI_COLOR_JSON_SCHEMA = {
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
} as const;

export class GeminiPredominantColor implements PredominantColorPort {
  lastRawArguments: unknown = null;

  constructor(
    private readonly client: GoogleGenAI,
    private readonly codec: ImageCodecPort,
    private readonly model = "gemini-3.5-flash-lite",
    private readonly retryBudget = 3,
  ) {}

  async identifyColor(image: RasterImage, signal?: AbortSignal): Promise<PredominantColorResult> {
    let response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>;
    try {
      const blob = await this.codec.encode(image, "image/png");
      const b64 = bytesToBase64(await blobToBytes(blob));
      response = await withRetry(
        () =>
          this.client.models.generateContent({
            model: this.model,
            contents: [
              { text: "Identify the predominant color in this image." },
              { inlineData: { mimeType: "image/png", data: b64 } },
            ],
            config: {
              systemInstruction: PREDOMINANT_COLOR_PROMPT,
              responseMimeType: "application/json",
              responseJsonSchema: GEMINI_COLOR_JSON_SCHEMA,
            },
          }),
        { budget: this.retryBudget, signal },
      );
    } catch (err) {
      throw new ClassificationError(`Gemini color naming failed: ${(err as Error).message}`);
    }

    const rawText =
      (response as { text?: string }).text ??
      (response as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
        .candidates?.[0]?.content?.parts?.find((p) => typeof p.text === "string")?.text;

    if (!rawText) {
      throw new ClassificationError("Gemini did not return JSON text for predominant color");
    }

    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(rawText) as Record<string, unknown>;
    } catch (err) {
      throw new ClassificationError(`could not parse Gemini color JSON: ${(err as Error).message}`);
    }

    const colorName = String(raw.color_name ?? "").trim().toLowerCase();
    if (!colorName) {
      throw new ClassificationError("Gemini did not return a non-empty color_name");
    }
    this.lastRawArguments = raw;

    const meta = (response as unknown as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } })
      .usageMetadata;
    return {
      colorName,
      justificative: typeof raw.justificative_for_color_name === "string" ? raw.justificative_for_color_name : undefined,
      rawArguments: raw,
      prompt: PREDOMINANT_COLOR_PROMPT,
      provider: "gemini",
      model: this.model,
      usage: { inputTokens: meta?.promptTokenCount ?? 0, outputTokens: meta?.candidatesTokenCount ?? 0 },
    };
  }
}
