import { describe, it, expect, vi } from "vitest";
import { OpenAIColorClassifier, TOOL_SCHEMA } from "@/adapters/outbound/openaiClassifier.ts";
import { ClassificationError } from "@/domain/errors.ts";
import { TOOL_NAME } from "@/domain/prompts.ts";
import type { RasterImage } from "@/domain/models.ts";
import type { ImageCodecPort } from "@/application/ports.ts";

const img: RasterImage = { width: 2, height: 2, channels: 4, data: new Uint8Array(16) };
const codec: ImageCodecPort = {
  decode: async () => img,
  encode: async () => new Blob([new Uint8Array([1, 2, 3])]),
};

function client(create: (...a: unknown[]) => unknown) {
  return { responses: { create: vi.fn(create) } } as never;
}

const goodArgs = JSON.stringify({
  color_name: "AZUL", is_graphic_design: true, is_background_a_solid_color: false, has_translucid_object: true,
});

describe("OpenAIColorClassifier (stubbed SDK)", () => {
  it("parses the function_call into a ColorClassification (lowercased)", async () => {
    const c = client(async () => ({ output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }] }));
    const clf = new OpenAIColorClassifier(c, codec, "gpt-5-nano");
    const res = await clf.classify(img);
    expect(res.colorName).toBe("azul");
    expect(res.isGraphicDesign).toBe(true);
    expect(res.hasTranslucidObject).toBe(true);
    expect(res.rawArguments).toBeTruthy();
  });

  it("sends input_image + tool_choice + strict schema", async () => {
    const create = vi.fn(async () => ({ output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }] }));
    const clf = new OpenAIColorClassifier({ responses: { create } } as never, codec, "m");
    await clf.classify(img);
    const body = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect((body.input as unknown[]).length).toBe(1);
    expect(body.tool_choice).toEqual({ type: "function", name: TOOL_NAME });
    expect((body.tools as unknown[])[0]).toBe(TOOL_SCHEMA);
    expect(TOOL_SCHEMA.strict).toBe(true);
  });

  it("missing function_call -> ClassificationError", async () => {
    const c = client(async () => ({ output: [{ type: "message" }] }));
    await expect(new OpenAIColorClassifier(c, codec, "m").classify(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("SDK throw -> wrapped ClassificationError", async () => {
    const c = client(async () => { throw new Error("network"); });
    await expect(new OpenAIColorClassifier(c, codec, "m").classify(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("retries a 429 then succeeds", async () => {
    let n = 0;
    const create = vi.fn(async () => {
      if (n++ === 0) throw Object.assign(new Error("rate"), { status: 429 });
      return { output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }] };
    });
    const clf = new OpenAIColorClassifier({ responses: { create } } as never, codec, "m", "high", 3);
    const res = await clf.classify(img);
    expect(res.colorName).toBe("azul");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400", async () => {
    const create = vi.fn(async () => { throw Object.assign(new Error("bad"), { status: 400 }); });
    await expect(new OpenAIColorClassifier({ responses: { create } } as never, codec, "m", "high", 3).classify(img)).rejects.toBeInstanceOf(ClassificationError);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
