import { describe, it, expect } from "vitest";
import { DeterministicEditor, ScriptedClassifier, InlineSolver } from "@/testing/fakes.ts";
import { DEFAULT_COLOR_TARGETS } from "@/application/settings.ts";
import type { RasterImage } from "@/domain/models.ts";

const img: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };

describe("fakes honor the port contracts", () => {
  it("ScriptedClassifier returns the scripted classification", async () => {
    const c = await new ScriptedClassifier({ colorName: "x", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false }).classify(img);
    expect(c.colorName).toBe("x");
    expect(c.rawArguments).toBeDefined();
  });

  it("DeterministicEditor.recolor returns keyed RGB result", async () => {
    const ed = new DeterministicEditor();
    const r = await ed.recolor(img, { predominantColor: "x", target: DEFAULT_COLOR_TARGETS[2], isDesign: true });
    expect(r.colorKey).toBe("green");
    expect(r.colorHex).toBe("#00b45a");
    expect(r.image.channels).toBe(3);
  });

  it("DeterministicEditor.preWhiten produces alpha", async () => {
    const rgb: RasterImage = { width: 2, height: 2, channels: 3, data: new Uint8Array(2 * 2 * 3).fill(100) };
    const pw = await new DeterministicEditor().preWhiten(rgb);
    expect(pw.image.channels).toBe(4);
  });

  it("InlineSolver runs the domain solve", async () => {
    const ed = new DeterministicEditor();
    const bands: Uint8Array[] = [];
    for (const t of DEFAULT_COLOR_TARGETS) {
      const r = await ed.recolor(img, { predominantColor: "x", target: t, isDesign: true });
      bands.push(r.image.data);
    }
    const out = await new InlineSolver().solve(bands, 4, 4, DEFAULT_COLOR_TARGETS.map((t) => t.key));
    expect(out.alpha.length).toBe(16);
  });
});
