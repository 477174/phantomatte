import { describe, it, expect } from "vitest";
import { buildContainer } from "@/composition/container.ts";
import { defaultSettings } from "@/application/settings.ts";
import type { RasterImage } from "@/domain/models.ts";

function truth(h = 24, w = 24): RasterImage {
  // realistic: transparent border (bg visible) + varied interior alpha, so the
  // 4-background solve is well-posed (like real generated images).
  const data = new Uint8Array(h * w * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      data[i * 4] = 200; data[i * 4 + 1] = 100; data[i * 4 + 2] = 50;
      const inner = x > 6 && x < 18 && y > 6 && y < 18;
      data[i * 4 + 3] = inner ? Math.round(((x - 6) / 12) * 255) : 0;
    }
  return { width: w, height: h, channels: 4, data };
}

describe("composition/container", () => {
  it("provider=fake wires a working use case end-to-end (no network)", async () => {
    const { useCase } = await buildContainer({ provider: "fake", settings: defaultSettings() });
    const result = await useCase.execute(truth());
    expect(result.rgba.channels).toBe(4);
    expect(result.alpha.width).toBe(24);
    expect(result.classification.colorName).toBe("azul");
  });

  it("live provider works in default Google-only mode with just a Gemini key", async () => {
    const c = await buildContainer({
      provider: "live",
      keys: { gemini: "AIza-only" },
      settings: defaultSettings(),
    });
    expect(c.useCase).toBeTruthy();
  });

  it("live provider validates required keys for each selected provider", async () => {
    await expect(buildContainer({ provider: "live", settings: defaultSettings() })).rejects.toThrow(/gemini/i);

    const openaiSettings = defaultSettings();
    openaiSettings.providers.colorNamer = "openai";
    await expect(
      buildContainer({ provider: "live", keys: { gemini: "AIza" }, settings: openaiSettings }),
    ).rejects.toThrow(/openai/i);

    const jevSettings = defaultSettings();
    jevSettings.providers.flagDecider = "typesafe-jev";
    await expect(
      buildContainer({ provider: "live", keys: { gemini: "AIza" }, settings: jevSettings }),
    ).rejects.toThrow(/typesafe/i);
  });

  it("demo provider requires demoBundle", async () => {
    await expect(buildContainer({ provider: "demo", settings: defaultSettings() })).rejects.toThrow(/demoBundle/i);
  });

  it("demo provider wires demo adapters with a worker factory", async () => {
    const t = truth();
    const mkWorker = () => {
      const w = {
        onmessage: null as ((ev: MessageEvent) => void) | null,
        onerror: null as ((ev: ErrorEvent) => void) | null,
        postMessage() {
          queueMicrotask(() => {
            w.onmessage?.({
              data: {
                type: "done",
                output: {
                  rgba8: new Uint8Array(24 * 24 * 4),
                  alpha: new Uint8Array(24 * 24),
                  residual: new Float64Array(24 * 24),
                  width: 24,
                  height: 24,
                  estimatedBackgrounds: { light_gray: [216, 216, 216] },
                },
              },
            } as MessageEvent);
          });
        },
        terminate() {},
      };
      return w as unknown as Worker;
    };
    const { useCase } = await buildContainer({
      provider: "demo",
      settings: defaultSettings(),
      makeWorker: mkWorker,
      demoBundle: {
        manifest: {
          id: "t",
          title: "Test",
          source: "input.png",
          classification: {
            colorName: "amber",
            isGraphicDesign: false,
            isBackgroundASolidColor: false,
            hasTranslucidObject: true,
            rawArguments: {},
            prompt: "p",
            model: "gemini-3.5-flash-lite + gemini-decision-2",
          },
          preWhiten: { file: "pw.png", prompt: "pw", model: "gemini-3.1-flash-image" },
          variants: [
            { key: "light_gray", hex: "#d8d8d8", file: "lg.png", prompt: "p", model: "gemini-3.1-flash-image" },
            { key: "dark_gray", hex: "#2A2A2A", file: "dg.png", prompt: "p", model: "gemini-3.1-flash-image" },
            { key: "green", hex: "#00b45a", file: "g.png", prompt: "p", model: "gemini-3.1-flash-image" },
            { key: "pink", hex: "#f26fb0", file: "pk.png", prompt: "p", model: "gemini-3.1-flash-image" },
          ],
        },
        input: t,
        preWhiten: t,
        variants: { light_gray: t, dark_gray: t, green: t, pink: t },
      },
    });
    const out = await useCase.execute(t);
    expect(out.classification.colorName).toBe("amber");
    expect(out.rgba.width).toBe(24);
  });
});
