// ImageFlagsDecisionPort via Google Gemini Decisions API v1beta (gemini-decision-2).
// Single prefill pass over the shared image input with 3 parallel noul questions
// and zero output tokens.

import { ClassificationError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import { FLAG_DECISION_QUESTIONS } from "@/domain/prompts.ts";
import type { FlagDecision, ImageCodecPort, ImageFlagsDecisionPort, ImageFlagsResult } from "@/application/ports.ts";
import { blobToBytes, bytesToBase64 } from "./blob.ts";
import { withRetry } from "./retry.ts";

export const GEMINI_DECISIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions";

const PROMPT_SUMMARY = Object.entries(FLAG_DECISION_QUESTIONS)
  .map(([k, q]) => `${k}: ${q.instructions}`)
  .join("\n");

interface HttpStatusError extends Error {
  status?: number;
}

interface GeminiNoulAnswer {
  type?: string;
  noul?: number;
  confidence?: number;
}

interface GeminiDecisionsResponse {
  answers?: Record<string, GeminiNoulAnswer>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
  };
}

function parseNoul(answers: Record<string, GeminiNoulAnswer> | undefined, key: string): FlagDecision {
  const ans = answers?.[key];
  if (!ans || typeof ans.noul !== "number" || Number.isNaN(ans.noul)) {
    throw new ClassificationError(`Gemini Decisions API missing numeric noul answer for '${key}'`);
  }
  return {
    value: ans.noul >= 0.5,
    probability: ans.noul,
    confidence: typeof ans.confidence === "number" ? ans.confidence : undefined,
  };
}

export class GeminiDecisionFlagDecider implements ImageFlagsDecisionPort {
  constructor(
    private readonly apiKey: string,
    private readonly codec: ImageCodecPort,
    private readonly model = "gemini-decision-2",
    private readonly retryBudget = 3,
    private readonly fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {}

  async decideFlags(image: RasterImage, signal?: AbortSignal): Promise<ImageFlagsResult> {
    let data: GeminiDecisionsResponse;
    try {
      const blob = await this.codec.encode(image, "image/png");
      const b64 = bytesToBase64(await blobToBytes(blob));
      const body = {
        model: this.model,
        input: [{ type: "image", data: b64, mime_type: "image/png", resolution: "medium" }],
        questions: {
          is_graphic_design: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.is_graphic_design.instructions,
            criteria: {
              true_description: FLAG_DECISION_QUESTIONS.is_graphic_design.trueDescription,
              false_description: FLAG_DECISION_QUESTIONS.is_graphic_design.falseDescription,
            },
          },
          is_background_a_solid_color: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.instructions,
            criteria: {
              true_description: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.trueDescription,
              false_description: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.falseDescription,
            },
          },
          has_translucid_object: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.has_translucid_object.instructions,
            criteria: {
              true_description: FLAG_DECISION_QUESTIONS.has_translucid_object.trueDescription,
              false_description: FLAG_DECISION_QUESTIONS.has_translucid_object.falseDescription,
            },
          },
        },
      };

      const doFetch = this.fetchFn;
      data = await withRetry(
        async () => {
          const res = await doFetch(GEMINI_DECISIONS_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": this.apiKey,
            },
            body: JSON.stringify(body),
            signal,
          });
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            const err: HttpStatusError = new Error(`HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`);
            err.status = res.status;
            throw err;
          }
          return (await res.json()) as GeminiDecisionsResponse;
        },
        { budget: this.retryBudget, signal },
      );
    } catch (err) {
      if (err instanceof ClassificationError) throw err;
      throw new ClassificationError(`Gemini Decisions call failed: ${(err as Error).message}`);
    }

    const isGraphic = parseNoul(data.answers, "is_graphic_design");
    const isSolid = parseNoul(data.answers, "is_background_a_solid_color");
    const hasTranslucid = parseNoul(data.answers, "has_translucid_object");

    return {
      isGraphicDesign: isGraphic.value,
      isBackgroundASolidColor: isSolid.value,
      hasTranslucidObject: hasTranslucid.value,
      decisions: {
        is_graphic_design: isGraphic,
        is_background_a_solid_color: isSolid,
        has_translucid_object: hasTranslucid,
      },
      rawResponse: data,
      prompt: PROMPT_SUMMARY,
      provider: "gemini",
      model: this.model,
      usage: {
        inputTokens: data.usage?.total_input_tokens ?? 0,
        outputTokens: data.usage?.total_output_tokens ?? 0,
      },
    };
  }
}
