// ImageEditorPort via @google/genai (browser). Shapes verified from
// @google/genai@2.16.0 (W-A): generateContent -> candidates[].content.parts[],
// image part inlineData is Blob { data: base64, mimeType }. Wraps -> EditError.

import type { GoogleGenAI } from "@google/genai";
import { EditError } from "@/domain/errors.ts";
import type { ColorTarget, PreWhitenResult, RasterImage, RecolorResult } from "@/domain/models.ts";
import { buildPreWhitenPrompt, buildRecolorPrompt } from "@/domain/prompts.ts";
import type { ImageCodecPort, ImageEditorPort } from "@/application/ports.ts";
import { withRetry } from "./retry.ts";
import { blobToBytes, bytesToBase64 } from "./blob.ts";

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class GeminiImageEditor implements ImageEditorPort {
  constructor(
    private readonly client: GoogleGenAI,
    private readonly codec: ImageCodecPort,
    private readonly model: string,
    private readonly retryBudget = 3,
  ) {}

  private async generate(prompt: string, image: RasterImage, errorMsg: string, signal?: AbortSignal): Promise<{ image: RasterImage; usage: { inputTokens: number; outputTokens: number; images: number } }> {
    const blob = await this.codec.encode(image, "image/png");
    const b64 = bytesToBase64(await blobToBytes(blob));
    let response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>;
    try {
      response = await withRetry(
        () =>
          this.client.models.generateContent({
            model: this.model,
            contents: [{ text: prompt }, { inlineData: { mimeType: "image/png", data: b64 } }],
          }),
        { budget: this.retryBudget, signal },
      );
    } catch (err) {
      throw new EditError(`Gemini call failed: ${(err as Error).message}`);
    }

    const meta = (response as unknown as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }).usageMetadata;
    const usage = { inputTokens: meta?.promptTokenCount ?? 0, outputTokens: meta?.candidatesTokenCount ?? 0, images: 1 };

    const parts =
      (response as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }> })
        .candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      const data = part.inlineData?.data;
      if (data) return { image: await this.codec.decode(base64ToBytes(data)), usage };
    }
    throw new EditError(errorMsg);
  }

  async preWhiten(
    image: RasterImage,
    opts: { hasTranslucidObject: boolean; isGraphicDesign: boolean; promptOverride?: { preWhiten?: string; translucidness?: string } },
    signal?: AbortSignal,
  ): Promise<PreWhitenResult> {
    const prompt =
      opts.promptOverride?.preWhiten !== undefined || opts.promptOverride?.translucidness !== undefined
        ? (opts.promptOverride?.preWhiten ?? "") + (opts.promptOverride?.translucidness ?? "")
        : buildPreWhitenPrompt(opts.hasTranslucidObject, opts.isGraphicDesign);
    const out = await this.generate(prompt, image, "Gemini did not return a pre-whitened image", signal);
    return { image: out.image, prompt, model: this.model, usage: out.usage };
  }

  async recolor(
    image: RasterImage,
    opts: { predominantColor: string; target: ColorTarget; isDesign: boolean; promptOverride?: string },
    signal?: AbortSignal,
  ): Promise<RecolorResult> {
    const prompt =
      opts.promptOverride ?? buildRecolorPrompt(opts.predominantColor, opts.target.hex, opts.isDesign);
    const out = await this.generate(prompt, image, `Gemini did not return an image for ${opts.target.key}`, signal);
    return { image: out.image, prompt, colorKey: opts.target.key, colorHex: opts.target.hex, model: this.model, usage: out.usage };
  }
}
