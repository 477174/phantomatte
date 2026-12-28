import { describe, it, expect, vi } from "vitest";
import { OpenAIPredominantColor, TOOL_SCHEMA } from "@/adapters/outbound/openaiClassifier.ts";
import { ClassificationError } from "@/domain/errors.ts";
import { PREDOMINANT_COLOR_PROMPT, TOOL_NAME } from "@/domain/prompts.ts";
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
  justificative_for_color_name: "largest area is blue",
  color_name: "AZUL",
});

describe("OpenAIPredominantColor (stubbed SDK)", () => {
  it("parses the color-only function_call (lowercased) and sets provider=openai", async () => {
    const c = client(async () => ({
      output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }],
      usage: { input_tokens: 120, output_tokens: 18 },
    }));
    const namer = new OpenAIPredominantColor(c, codec, "gpt-5-nano");
    const res = await namer.identifyColor(img);
    expect(res.colorName).toBe("azul");
    expect(res.provider).toBe("openai");
    expect(res.justificative).toBe("largest area is blue");
    expect(res.prompt).toBe(PREDOMINANT_COLOR_PROMPT);
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 18 });
  });

  it("sends input_image + tool_choice + color-only strict schema (no booleans)", async () => {
    const create = vi.fn(async () => ({ output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }] }));
    const namer = new OpenAIPredominantColor({ responses: { create } } as never, codec, "gpt-5-nano");
    await namer.identifyColor(img);
    const body = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect((body.input as unknown[]).length).toBe(1);
    expect(body.instructions).toBe(PREDOMINANT_COLOR_PROMPT);
    expect(body.tool_choice).toEqual({ type: "function", name: TOOL_NAME });
    expect((body.tools as unknown[])[0]).toBe(TOOL_SCHEMA);
    expect(TOOL_SCHEMA.strict).toBe(true);
    expect(Object.keys(TOOL_SCHEMA.parameters.properties).sort()).toEqual([
      "color_name",
      "justificative_for_color_name",
    ]);
  });

  it("missing function_call -> ClassificationError", async () => {
    const c = client(async () => ({ output: [{ type: "message" }] }));
    await expect(new OpenAIPredominantColor(c, codec, "m").identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("empty color_name -> ClassificationError", async () => {
    const c = client(async () => ({
      output: [{ type: "function_call", name: TOOL_NAME, arguments: JSON.stringify({ justificative_for_color_name: "x", color_name: "  " }) }],
    }));
    await expect(new OpenAIPredominantColor(c, codec, "m").identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("SDK throw -> wrapped ClassificationError", async () => {
    const c = client(async () => { throw new Error("network"); });
    await expect(new OpenAIPredominantColor(c, codec, "m").identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);
  });

  it("retries a 429 then succeeds", async () => {
    let n = 0;
    const create = vi.fn(async () => {
      if (n++ === 0) throw Object.assign(new Error("rate"), { status: 429 });
      return { output: [{ type: "function_call", name: TOOL_NAME, arguments: goodArgs }] };
    });
    const namer = new OpenAIPredominantColor({ responses: { create } } as never, codec, "m", "high", 3);
    const res = await namer.identifyColor(img);
    expect(res.colorName).toBe("azul");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 400", async () => {
    const create = vi.fn(async () => { throw Object.assign(new Error("bad"), { status: 400 }); });
    await expect(new OpenAIPredominantColor({ responses: { create } } as never, codec, "m", "high", 3).identifyColor(img)).rejects.toBeInstanceOf(ClassificationError);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
