import { describe, it, expect, vi } from "vitest";
import { GeminiImageEditor } from "@/adapters/outbound/geminiEditor.ts";
import { EditError } from "@/domain/errors.ts";
import { DESIGN_PROMPT_TEMPLATE, PROMPT_TEMPLATE } from "@/domain/prompts.ts";
import type { RasterImage } from "@/domain/models.ts";
import type { ImageCodecPort } from "@/application/ports.ts";

const img: RasterImage = { width: 2, height: 2, channels: 3, data: new Uint8Array(12) };

// codec: encode returns 1 byte; decode returns a marker image so we can assert round-trip
const codec: ImageCodecPort = {
  encode: async () => new Blob([new Uint8Array([9])]),
  decode: async (bytes) => ({ width: 1, height: 1, channels: 4, data: bytes }),
};

const imgPart = { inlineData: { data: btoa("XYZ"), mimeType: "image/png" } };
function client(gen: (...a: unknown[]) => unknown) {
  return { models: { generateContent: vi.fn(gen) } } as never;
}

describe("GeminiImageEditor (stubbed SDK)", () => {
  it("recolor returns a RasterImage from inlineData", async () => {
    const c = client(async () => ({ candidates: [{ content: { parts: [imgPart] } }] }));
    const ed = new GeminiImageEditor(c, codec, "gemini-test");
    const r = await ed.recolor(img, { predominantColor: "azul", target: { key: "green", hex: "#00b45a" }, isDesign: false });
    expect(r.colorKey).toBe("green");
    expect(r.image.width).toBe(1);
  });

  it("non-design prompt keeps predominant; design drops it", async () => {
    const gen = vi.fn(async () => ({ candidates: [{ content: { parts: [imgPart] } }] }));
    const ed = new GeminiImageEditor({ models: { generateContent: gen } } as never, codec, "m");
    const nd = await ed.recolor(img, { predominantColor: "azul", target: { key: "g", hex: "#00b45a" }, isDesign: false });
    expect(nd.prompt).toBe(PROMPT_TEMPLATE.replace("{predominant_color}", "azul").replace("{current_color}", "#00b45a"));
    const d = await ed.recolor(img, { predominantColor: "azul", target: { key: "p", hex: "#f26fb0" }, isDesign: true });
    expect(d.prompt).toBe(DESIGN_PROMPT_TEMPLATE.replace("{current_color}", "#f26fb0"));
    expect(d.prompt.includes("azul")).toBe(false);
  });

  it("no image part -> EditError", async () => {
    const c = client(async () => ({ candidates: [{ content: { parts: [{ text: "nope" }] } }] }));
    await expect(new GeminiImageEditor(c, codec, "m").recolor(img, { predominantColor: "x", target: { key: "g", hex: "#00b45a" }, isDesign: false })).rejects.toBeInstanceOf(EditError);
  });

  it("SDK throw -> wrapped EditError", async () => {
    const c = client(async () => { throw new Error("boom"); });
    await expect(new GeminiImageEditor(c, codec, "m").preWhiten(img, { hasTranslucidObject: false, isGraphicDesign: true })).rejects.toBeInstanceOf(EditError);
  });
});
