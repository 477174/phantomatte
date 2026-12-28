import { describe, it, expect, vi } from "vitest";
import {
  DemoColorClassifier,
  DemoImageEditor,
  loadDemoBundle,
  type DemoManifest,
  type LoadedDemoBundle,
} from "@/adapters/outbound/demoProvider.ts";
import { CancelledError } from "@/domain/errors.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";

const sampleImg = (v: number): RasterImage => ({
  width: 2,
  height: 2,
  channels: 4,
  data: new Uint8Array(2 * 2 * 4).fill(v),
});

const manifest: DemoManifest = {
  id: "sample-bottle",
  title: "Translucent crystal bottle",
  source: "input.png",
  classification: {
    colorName: "amber",
    isGraphicDesign: false,
    isBackgroundASolidColor: false,
    hasTranslucidObject: true,
    rawArguments: { color_name: "amber" },
    prompt: "dev prompt",
    model: "gpt-5-nano",
    usage: { inputTokens: 100, outputTokens: 20 },
  },
  preWhiten: {
    file: "pre-whitened.png",
    prompt: "prewhiten prompt",
    model: "gemini-3.1-flash-image",
    usage: { inputTokens: 50, outputTokens: 10, images: 1 },
  },
  variants: [
    { key: "light_gray", hex: "#d8d8d8", file: "recolor-light_gray.png", prompt: "p1", model: "gemini-3.1-flash-image" },
    { key: "dark_gray", hex: "#2A2A2A", file: "recolor-dark_gray.png", prompt: "p2", model: "gemini-3.1-flash-image" },
  ],
};

describe("demoProvider", () => {
  it("loadDemoBundle fetches manifest and decodes all assets under baseUrl", async () => {
    const codec: ImageCodecPort = {
      encode: vi.fn(),
      decode: vi.fn(async (bytes: Uint8Array) => sampleImg(bytes[0] ?? 0)),
    };
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith("/demo/manifest.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (s.endsWith("/demo/input.png")) return new Response(new Uint8Array([1]), { status: 200 });
      if (s.endsWith("/demo/pre-whitened.png")) return new Response(new Uint8Array([2]), { status: 200 });
      if (s.endsWith("/demo/recolor-light_gray.png")) return new Response(new Uint8Array([3]), { status: 200 });
      if (s.endsWith("/demo/recolor-dark_gray.png")) return new Response(new Uint8Array([4]), { status: 200 });
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const bundle = await loadDemoBundle("/phantomatte/", codec, undefined, fetchMock);
    expect(bundle.input.data[0]).toBe(1);
    expect(bundle.preWhiten?.data[0]).toBe(2);
    expect(bundle.variants.light_gray.data[0]).toBe(3);
    expect(bundle.variants.dark_gray.data[0]).toBe(4);
  });

  it("loadDemoBundle throws clearly on non-OK HTTP status", async () => {
    const codec: ImageCodecPort = { encode: vi.fn(), decode: vi.fn() };
    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 })) as unknown as typeof fetch;
    await expect(loadDemoBundle("/phantomatte/", codec, undefined, fetchMock)).rejects.toThrow(/404/);
  });

  it("DemoColorClassifier and DemoImageEditor replay manifest results and respect AbortSignal", async () => {
    const bundle: LoadedDemoBundle = {
      manifest,
      input: sampleImg(1),
      preWhiten: sampleImg(2),
      variants: { light_gray: sampleImg(3), dark_gray: sampleImg(4) },
    };
    const classifier = new DemoColorClassifier(bundle, 0);
    const editor = new DemoImageEditor(bundle, 0);

    const clf = await classifier.classify(bundle.input);
    expect(clf.colorName).toBe("amber");
    const pw = await editor.preWhiten(bundle.input, { hasTranslucidObject: true, isGraphicDesign: false });
    expect(pw.image).toBe(bundle.preWhiten);
    const rc = await editor.recolor(bundle.input, {
      predominantColor: "branco",
      target: { key: "dark_gray", hex: "#2A2A2A" },
      isDesign: true,
    });
    expect(rc.image).toBe(bundle.variants.dark_gray);
    expect(rc.colorKey).toBe("dark_gray");

    const controller = new AbortController();
    controller.abort();
    await expect(classifier.classify(bundle.input, controller.signal)).rejects.toBeInstanceOf(CancelledError);
    await expect(editor.recolor(bundle.input, {
      predominantColor: "branco",
      target: { key: "light_gray", hex: "#d8d8d8" },
      isDesign: true,
    }, controller.signal)).rejects.toBeInstanceOf(CancelledError);
  });
});
