// Ports (interfaces) owned by the application core. Adapters implement these.
// All provider-facing methods accept an AbortSignal (cancellation).

import type {
  CallTokens,
  ColorClassification,
  ColorTarget,
  PreWhitenResult,
  RasterImage,
  RecolorResult,
  SolveOutput,
} from "@/domain/models.ts";
import type { ProviderId } from "@/domain/pricing.ts";

export interface ClassificationSubCall {
  readonly provider: ProviderId;
  readonly model: string;
  readonly call: string;
  readonly usage: CallTokens;
}

export interface ClassificationResult extends ColorClassification {
  /** raw tool arguments / combined evidence for the research inspector */
  readonly rawArguments: unknown;
  readonly prompt: string;
  readonly model: string;
  readonly provider?: ProviderId;
  readonly usage?: CallTokens;
  /** Optional split sub-calls (natural-language color namer + decision model). */
  readonly calls?: ClassificationSubCall[];
}

export interface PredominantColorResult {
  readonly colorName: string;
  readonly justificative?: string;
  readonly rawArguments: unknown;
  readonly prompt: string;
  readonly provider: "openai" | "gemini";
  readonly model: string;
  readonly usage?: CallTokens;
}

export interface PredominantColorPort {
  identifyColor(image: RasterImage, signal?: AbortSignal): Promise<PredominantColorResult>;
}

export interface FlagDecision {
  readonly value: boolean;
  readonly probability: number;
  readonly confidence?: number;
}

export interface ImageFlagsResult {
  readonly isGraphicDesign: boolean;
  readonly isBackgroundASolidColor: boolean;
  readonly hasTranslucidObject: boolean;
  readonly decisions: {
    readonly is_graphic_design: FlagDecision;
    readonly is_background_a_solid_color: FlagDecision;
    readonly has_translucid_object: FlagDecision;
  };
  readonly rawResponse: unknown;
  readonly prompt: string;
  readonly provider: "gemini" | "typesafe";
  readonly model: string;
  readonly usage?: CallTokens;
}

export interface ImageFlagsDecisionPort {
  decideFlags(image: RasterImage, signal?: AbortSignal): Promise<ImageFlagsResult>;
}

export interface ColorClassifierPort {
  classify(
    image: RasterImage,
    signal?: AbortSignal,
    pinned?: Partial<ColorClassification>,
  ): Promise<ClassificationResult>;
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
