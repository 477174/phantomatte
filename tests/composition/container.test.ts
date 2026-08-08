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

  it("live provider requires keys", async () => {
    await expect(buildContainer({ provider: "live", settings: defaultSettings() })).rejects.toThrow(/keys/i);
  });
});
