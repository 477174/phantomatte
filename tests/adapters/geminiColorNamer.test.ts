import { describe, it, expect, vi } from "vitest";
import { GEMINI_COLOR_JSON_SCHEMA, GeminiPredominantColor } from "@/adapters/outbound/geminiColorNamer.ts";
import { ClassificationError } from "@/domain/errors.ts";
import { PREDOMINANT_COLOR_PROMPT } from "@/domain/prompts.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";

const img: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(64) };
const codec: ImageCodecPort = {
  decode: async () => img,
  encode: async () => new Blob([new Uint8Array([1, 2, 3])]),
};

function makeClient(generateContent: (...args: unknown[]) => unknown) {
  return { models: { generateContent: vi.fn(generateContent) } } as never;
}

describe("GeminiPredominantColor (stubbed SDK)", () => {
  it("parses JSON response (lowercased) and captures token usage", async () => {
    const generateContent = vi.fn(async () => ({
      text: JSON.stringify({ justificative_for_color_name: "warm neutral studio backdrop", color_name: "BEIGE" }),
      usageMetadata: { promptTokenCount: 310, candidatesTokenCount: 22 },
    }));
    const namer = new GeminiPredominantColor({ models: { generateContent } } as never, codec, "gemini-3.5-flash-lite");
    const res = await namer.identifyColor(img);

    expect(res.colorName).toBe("beige");
    expect(res.provider).toBe("gemini");
    expect(res.model).toBe("gemini-3.5-flash-lite");
    expect(res.prompt).toBe(PREDOMINANT_COLOR_PROMPT);
    expect(res.usage).toEqual({ inputTokens: 310, outputTokens: 22 });

    const req = (generateContent.mock.calls[0] as unknown[])[0] as {
      model: string;
      config: { systemInstruction: string; responseMimeType: string; responseJsonSchema: unknown };
    };
    expect(req.model).toBe("gemini-3.5-flash-lite");
    expect(req.config.systemInstruction).toBe(PREDOMINANT_COLOR_PROMPT);
    expect(req.config.responseMimeType).toBe("application/json");
    expect(req.config.responseJsonSchema).toBe(GEMINI_COLOR_JSON_SCHEMA);
  });

  it("wraps missing text or invalid JSON as ClassificationError", async () => {
    const empty = makeClient(async () => ({ candidates: [{ content: { parts: [] } }] }));
    await expect(new GeminiPredominantColor(empty, codec).identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);

    const badJson = makeClient(async () => ({ text: "{oops" }));
    await expect(new GeminiPredominantColor(badJson, codec).identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("retries 429 then succeeds", async () => {
    let calls = 0;
    const generateContent = vi.fn(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("rate"), { status: 429 });
      return { text: JSON.stringify({ justificative_for_color_name: "ok", color_name: "cyan" }) };
    });
    const res = await new GeminiPredominantColor({ models: { generateContent } } as never, codec).identifyColor(img);
    expect(res.colorName).toBe("cyan");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
});
