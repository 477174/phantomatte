import { describe, it, expect, vi } from "vitest";
import { JEV_IMAGE_REF, JevFlagDecider, TYPESAFE_SYSTEMONE_ENDPOINT } from "@/adapters/outbound/jevDecision.ts";
import { ClassificationError } from "@/domain/errors.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";

function makeCodec() {
  const encodedDims: Array<{ width: number; height: number }> = [];
  const codec: ImageCodecPort = {
    decode: async () => ({ width: 2, height: 2, channels: 4, data: new Uint8Array(16) }),
    encode: async (image: RasterImage) => {
      encodedDims.push({ width: image.width, height: image.height });
      return new Blob([new Uint8Array([1, 2, 3])]);
    },
  };
  return { codec, encodedDims };
}

const okBody = {
  model: "jev-1.16.0",
  answers: {
    is_graphic_design: { type: "noul", noul: 0.05 },
    is_background_a_solid_color: { type: "noul", noul: 0.22 },
    has_translucid_object: { type: "noul", noul: 0.94 },
  },
  usage: { input_tokens: 390, output_tokens: 0 },
};

describe("JevFlagDecider", () => {
  it("posts exact v1/systemone payload with danger-zone header and base64 PNG asset", async () => {
    const { codec, encodedDims } = makeCodec();
    const img: RasterImage = { width: 768, height: 768, channels: 3, data: new Uint8Array(768 * 768 * 3) };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200 }));
    const decider = new JevFlagDecider("ts-test", codec, "jev-1.16.0", 3, fetchMock as unknown as typeof fetch);
    const res = await decider.decideFlags(img);

    expect(encodedDims[0]).toEqual({ width: 768, height: 768 });
    expect(res.provider).toBe("typesafe");
    expect(res.model).toBe("jev-1.16.0");
    expect(res.isGraphicDesign).toBe(false);
    expect(res.isBackgroundASolidColor).toBe(false);
    expect(res.hasTranslucidObject).toBe(true);
    expect(res.usage).toEqual({ inputTokens: 390, outputTokens: 0 });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(TYPESAFE_SYSTEMONE_ENDPOINT);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer ts-test");
    expect(headers["TypeSafe-Danger-Zone-Images"]).toBe("true");
    const parsed = JSON.parse(String(init.body));
    expect(parsed.state).toEqual({ image: JEV_IMAGE_REF });
    expect(parsed.assets[JEV_IMAGE_REF].format).toBe("png");
    expect(parsed.questions.has_translucid_object.criteria.true).toBeTruthy();
    expect(parsed.questions.has_translucid_object.criteria.false).toBeTruthy();
  });

  it("auto-resizes images outside Jev's [280..1568] pixel bounds", async () => {
    const { codec, encodedDims } = makeCodec();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200 }));
    const decider = new JevFlagDecider("ts-test", codec, "jev-1.16.0", 3, fetchMock as unknown as typeof fetch);

    await decider.decideFlags({ width: 16, height: 16, channels: 4, data: new Uint8Array(16 * 16 * 4) });
    expect(encodedDims[0].width).toBeGreaterThanOrEqual(280);
    expect(encodedDims[0].height).toBeGreaterThanOrEqual(280);

    await decider.decideFlags({ width: 2048, height: 2048, channels: 3, data: new Uint8Array(2048 * 2048 * 3) });
    expect(encodedDims[1].width).toBeLessThanOrEqual(1568);
    expect(encodedDims[1].height).toBeLessThanOrEqual(1568);
  });

  it("retries 429 and wraps non-OK 400 in ClassificationError", async () => {
    const { codec } = makeCodec();
    const img: RasterImage = { width: 320, height: 320, channels: 3, data: new Uint8Array(320 * 320 * 3) };
    let n = 0;
    const retryFetch = vi.fn(async () => {
      n++;
      if (n === 1) return new Response("rate", { status: 429 });
      return new Response(JSON.stringify(okBody), { status: 200 });
    });
    const res = await new JevFlagDecider("k", codec, "jev-1.16.0", 3, retryFetch as unknown as typeof fetch).decideFlags(img);
    expect(res.hasTranslucidObject).toBe(true);
    expect(retryFetch).toHaveBeenCalledTimes(2);

    const badFetch = vi.fn(async () => new Response("bad", { status: 400 }));
    await expect(
      new JevFlagDecider("k", codec, "jev-1.16.0", 3, badFetch as unknown as typeof fetch).decideFlags(img),
    ).rejects.toBeInstanceOf(ClassificationError);
    expect(badFetch).toHaveBeenCalledTimes(1);
  });
});
