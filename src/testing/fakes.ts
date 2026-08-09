// Shipped deterministic fakes (production-importable, used by composition
// provider=fake AND the test suite). Port of phantomatte.testing.

import { hexToRgb, linearToSrgb, srgbToLinear } from "@/domain/color.ts";
import { solve } from "@/domain/compositing.ts";
import type {
  ColorClassification,
  ColorTarget,
  PreWhitenResult,
  RasterImage,
  RecolorResult,
  SolveOutput,
} from "@/domain/models.ts";
import type {
  ArtifactSinkPort,
  ClassificationResult,
  ClockPort,
  ColorClassifierPort,
  ImageEditorPort,
  SolvePort,
} from "@/application/ports.ts";

export class ScriptedClassifier implements ColorClassifierPort {
  constructor(private readonly classification: ColorClassification) {}
  async classify(_image?: RasterImage, _signal?: AbortSignal): Promise<ClassificationResult> {
    void _image;
    void _signal;
    return { ...this.classification, rawArguments: { scripted: true }, prompt: "fake-developer", model: "fake-classifier", usage: { inputTokens: 100, outputTokens: 20 } };
  }
}

/** Analytically composites a known RGBA truth over each target (linear light),
 * so the downstream solve recovers the known alpha. */
export class DeterministicEditor implements ImageEditorPort {
  constructor(public readonly model = "fake-editor") {}

  async preWhiten(
    image: RasterImage,
    _opts?: { hasTranslucidObject: boolean; isGraphicDesign: boolean },
    _signal?: AbortSignal,
  ): Promise<PreWhitenResult> {
    void _opts;
    void _signal;
    let out: RasterImage;
    if (image.channels === 4) {
      out = { ...image, data: image.data.slice() };
    } else {
      const data = new Uint8Array(image.width * image.height * 4);
      for (let i = 0; i < image.width * image.height; i++) {
        data[i * 4] = image.data[i * 3];
        data[i * 4 + 1] = image.data[i * 3 + 1];
        data[i * 4 + 2] = image.data[i * 3 + 2];
        data[i * 4 + 3] = 255;
      }
      out = { width: image.width, height: image.height, channels: 4, data };
    }
    return { image: out, prompt: "fake-prewhiten", model: this.model, usage: { inputTokens: 50, outputTokens: 0, images: 1 } };
  }

  async recolor(
    image: RasterImage,
    opts: { predominantColor: string; target: ColorTarget; isDesign: boolean; promptOverride?: string },
    _signal?: AbortSignal,
  ): Promise<RecolorResult> {
    void _signal;
    const { width: w, height: h } = image;
    const bg = hexToRgb(opts.target.hex).map((v) => srgbToLinear(v / 255));
    const out = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const a = image.channels === 4 ? image.data[i * 4 + 3] / 255 : 1;
      for (let c = 0; c < 3; c++) {
        const fg = image.channels === 4 ? image.data[i * 4 + c] : image.data[i * 3 + c];
        const fgLin = srgbToLinear(fg / 255);
        const obs = fgLin * a + bg[c] * (1 - a);
        out[i * 3 + c] = Math.round(Math.min(Math.max(linearToSrgb(obs), 0), 1) * 255);
      }
    }
    return {
      image: { width: w, height: h, channels: 3, data: out },
      prompt: `fake-recolor-${opts.target.key}`,
      colorKey: opts.target.key,
      colorHex: opts.target.hex,
      model: this.model,
      usage: { inputTokens: 50, outputTokens: 0, images: 1 },
    };
  }
}

/** In-memory SolvePort that runs the pure domain solve synchronously (no worker). */
export class InlineSolver implements SolvePort {
  async solve(
    bands: Uint8Array[],
    width: number,
    height: number,
    keys: string[],
    onProgress?: (f: number) => void,
  ): Promise<SolveOutput> {
    return solve(bands, height, width, keys, onProgress);
  }
}

/** ArtifactSinkPort spy that records calls in memory. */
export class MemorySink implements ArtifactSinkPort {
  jsonCalls: Array<[string, unknown]> = [];
  imageCalls: string[] = [];
  async recordJson(key: string, payload: unknown): Promise<void> {
    this.jsonCalls.push([key, payload]);
  }
  async recordImage(key: string, _image: RasterImage): Promise<void> {
    void _image;
    this.imageCalls.push(key);
  }
}

export class FixedClock implements ClockPort {
  private n = 0;
  constructor(private readonly stamp = "2026-01-01T00:00:00Z", private readonly runId = "run-fake") {}
  nowUtcStamp(): string {
    return this.stamp;
  }
  newRunId(): string {
    return `${this.runId}-${this.n++}`;
  }
}
