import { describe, it, expect, vi } from "vitest";
import { GEMINI_DECISIONS_ENDPOINT, GeminiDecisionFlagDecider } from "@/adapters/outbound/geminiDecision.ts";
import { ClassificationError } from "@/domain/errors.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";

const img: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(64) };
const codec: ImageCodecPort = {
  decode: async () => img,
  encode: async () => new Blob([new Uint8Array([1, 2, 3])]),
};

const okBody = {
  answers: {
    is_graphic_design: { type: "noul", noul: 0.08, confidence: 0.92 },
    is_background_a_solid_color: { type: "noul", noul: 0.14, confidence: 0.86 },
    has_translucid_object: { type: "noul", noul: 0.97, confidence: 0.97 },
  },
  usage: { total_input_tokens: 420, total_output_tokens: 0 },
};

describe("GeminiDecisionFlagDecider", () => {
  it("posts exact v1beta/decisions payload and parses noul probabilities with zero output tokens", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200 }));
    const decider = new GeminiDecisionFlagDecider("AIza-test", codec, "gemini-decision-2", 3, fetchMock as unknown as typeof fetch);
    const res = await decider.decideFlags(img);

    expect(res.provider).toBe("gemini");
    expect(res.model).toBe("gemini-decision-2");
    expect(res.isGraphicDesign).toBe(false);
    expect(res.isBackgroundASolidColor).toBe(false);
    expect(res.hasTranslucidObject).toBe(true);
    expect(res.decisions.has_translucid_object).toEqual({ value: true, probability: 0.97, confidence: 0.97 });
    expect(res.usage).toEqual({ inputTokens: 420, outputTokens: 0 });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(GEMINI_DECISIONS_ENDPOINT);
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("AIza-test");
    const parsed = JSON.parse(String(init.body));
    expect(parsed.model).toBe("gemini-decision-2");
    expect(parsed.input[0].type).toBe("image");
    expect(parsed.input[0].mime_type).toBe("image/png");
    expect(parsed.questions.is_graphic_design.type).toBe("noul");
    expect(parsed.questions.is_graphic_design.criteria.true_description).toBeTruthy();
    expect(parsed.questions.is_graphic_design.criteria.false_description).toBeTruthy();
  });

  it("retries 429 and does not retry 400", async () => {
    let n = 0;
    const retryFetch = vi.fn(async () => {
      n++;
      if (n === 1) return new Response("rate limit", { status: 429 });
      return new Response(JSON.stringify(okBody), { status: 200 });
    });
    const res = await new GeminiDecisionFlagDecider("k", codec, "gemini-decision-2", 3, retryFetch as unknown as typeof fetch).decideFlags(img);
    expect(res.hasTranslucidObject).toBe(true);
    expect(retryFetch).toHaveBeenCalledTimes(2);

    const badFetch = vi.fn(async () => new Response("bad request", { status: 400 }));
    await expect(
      new GeminiDecisionFlagDecider("k", codec, "gemini-decision-2", 3, badFetch as unknown as typeof fetch).decideFlags(img),
    ).rejects.toBeInstanceOf(ClassificationError);
    expect(badFetch).toHaveBeenCalledTimes(1);
  });
});
