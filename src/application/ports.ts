// Ports (interfaces) owned by the application core. Adapters implement these.
// All provider-facing methods accept an AbortSignal (cancellation).

import type {
  ColorClassification,
  ColorTarget,
  PreWhitenResult,
  RasterImage,
  RecolorResult,
  SolveOutput,
} from "@/domain/models.ts";

export interface ClassificationResult extends ColorClassification {
  /** raw tool arguments for the research inspector */
  readonly rawArguments: unknown;
  readonly prompt: string;
  readonly model: string;
  readonly usage?: { inputTokens: number; outputTokens: number; images?: number };
}

export interface ColorClassifierPort {
  classify(image: RasterImage, signal?: AbortSignal): Promise<ClassificationResult>;
}

export interface ImageEditorPort {
  preWhiten(
    image: RasterImage,
    opts: { hasTranslucidObject: boolean; isGraphicDesign: boolean; promptOverride?: { preWhiten?: string; translucidness?: string } },
    signal?: AbortSignal,
  ): Promise<PreWhitenResult>;

  recolor(
    image: RasterImage,
    opts: { predominantColor: string; target: ColorTarget; isDesign: boolean; promptOverride?: string },
    signal?: AbortSignal,
  ): Promise<RecolorResult>;
}

export interface ImageCodecPort {
  decode(bytes: Uint8Array): Promise<RasterImage>;
  encode(image: RasterImage, fmt?: string): Promise<Blob>;
}

export interface ArtifactSinkPort {
  recordJson(key: string, payload: unknown): Promise<void>;
  recordImage(key: string, image: RasterImage): Promise<void>;
}

export interface ClockPort {
  nowUtcStamp(): string;
  newRunId(): string;
}

export interface SolvePort {
  solve(
    bands: Uint8Array[],
    width: number,
    height: number,
    keys: string[],
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
  ): Promise<SolveOutput>;
}
