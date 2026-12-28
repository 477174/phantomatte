// ImageFlagsDecisionPort via TypeSafe AI System One API (Jev 1.16.0).
// Sends the image as a PNG base64 asset (opt-in TypeSafe-Danger-Zone-Images header)
// and evaluates 3 atomic noul questions in parallel with zero billed output tokens.

import { fitDimensionsWithinPixelBounds, nearestResizeRgb } from "@/domain/color.ts";
import { ClassificationError } from "@/domain/errors.ts";
import type { RasterImage } from "@/domain/models.ts";
import { FLAG_DECISION_QUESTIONS } from "@/domain/prompts.ts";
import type { FlagDecision, ImageCodecPort, ImageFlagsDecisionPort, ImageFlagsResult } from "@/application/ports.ts";
import { blobToBytes, bytesToBase64 } from "./blob.ts";
import { withRetry } from "./retry.ts";

export const TYPESAFE_SYSTEMONE_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const JEV_IMAGE_REF = "<phantomatte-input>";

const JEV_MIN_DIM = 280;
const JEV_MAX_DIM = 1568;
const JEV_MIN_PIXELS = 78_400;
const JEV_MAX_PIXELS = 2_458_624;

const PROMPT_SUMMARY = Object.entries(FLAG_DECISION_QUESTIONS)
  .map(([k, q]) => `${k}: ${q.instructions}`)
  .join("\n");

interface HttpStatusError extends Error {
  status?: number;
}

interface JevNoulAnswer {
  type?: string;
  noul?: number;
}

interface JevSystemOneResponse {
  model?: string;
  answers?: Record<string, JevNoulAnswer>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

function toRgbBuffer(img: RasterImage): Uint8Array {
  if (img.channels === 3) return img.data;
  const rgb = new Uint8Array(img.width * img.height * 3);
  for (let i = 0; i < img.width * img.height; i++) {
    rgb[i * 3] = img.data[i * 4];
    rgb[i * 3 + 1] = img.data[i * 4 + 1];
    rgb[i * 3 + 2] = img.data[i * 4 + 2];
  }
  return rgb;
}

function normalizeImageForJev(image: RasterImage): RasterImage {
  const fit = fitDimensionsWithinPixelBounds(
    image.width,
    image.height,
    JEV_MIN_DIM,
    JEV_MAX_DIM,
    JEV_MIN_PIXELS,
    JEV_MAX_PIXELS,
  );
  if (fit.width === image.width && fit.height === image.height) return image;
  const resized = nearestResizeRgb(toRgbBuffer(image), image.width, image.height, fit.width, fit.height);
  return { width: fit.width, height: fit.height, channels: 3, data: resized };
}

function parseNoul(answers: Record<string, JevNoulAnswer> | undefined, key: string): FlagDecision {
  const ans = answers?.[key];
  if (!ans || typeof ans.noul !== "number" || Number.isNaN(ans.noul)) {
    throw new ClassificationError(`TypeSafe Jev missing numeric noul answer for '${key}'`);
  }
  return {
    value: ans.noul >= 0.5,
    probability: ans.noul,
  };
}

export class JevFlagDecider implements ImageFlagsDecisionPort {
  constructor(
    private readonly apiKey: string,
    private readonly codec: ImageCodecPort,
    private readonly model = "jev-1.16.0",
    private readonly retryBudget = 3,
    private readonly fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {}

  async decideFlags(image: RasterImage, signal?: AbortSignal): Promise<ImageFlagsResult> {
    let data: JevSystemOneResponse;
    try {
      const fitted = normalizeImageForJev(image);
      const blob = await this.codec.encode(fitted, "image/png");
      const b64 = bytesToBase64(await blobToBytes(blob));
      const body = {
        model: this.model,
        state: { image: JEV_IMAGE_REF },
        assets: {
          [JEV_IMAGE_REF]: { type: "image", format: "png", data_base64: b64 },
        },
        questions: {
          is_graphic_design: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.is_graphic_design.instructions,
            criteria: {
              true: FLAG_DECISION_QUESTIONS.is_graphic_design.trueDescription,
              false: FLAG_DECISION_QUESTIONS.is_graphic_design.falseDescription,
            },
          },
          is_background_a_solid_color: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.instructions,
            criteria: {
              true: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.trueDescription,
              false: FLAG_DECISION_QUESTIONS.is_background_a_solid_color.falseDescription,
            },
          },
          has_translucid_object: {
            type: "noul",
            instructions: FLAG_DECISION_QUESTIONS.has_translucid_object.instructions,
            criteria: {
              true: FLAG_DECISION_QUESTIONS.has_translucid_object.trueDescription,
              false: FLAG_DECISION_QUESTIONS.has_translucid_object.falseDescription,
            },
          },
        },
      };

      const doFetch = this.fetchFn;
      data = await withRetry(
        async () => {
          const res = await doFetch(TYPESAFE_SYSTEMONE_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${this.apiKey}`,
              "TypeSafe-Danger-Zone-Images": "true",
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
          return (await res.json()) as JevSystemOneResponse;
        },
        { budget: this.retryBudget, signal },
      );
    } catch (err) {
      if (err instanceof ClassificationError) throw err;
      throw new ClassificationError(`TypeSafe Jev call failed: ${(err as Error).message}`);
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
      provider: "typesafe",
      model: data.model ?? this.model,
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
      },
    };
  }
}
