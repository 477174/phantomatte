// Pure domain value objects (mirror phantomatte.domain.models). Arrays only.

/** Format-agnostic in-memory image: RGBA or RGB, row-major uint8. */
export interface RasterImage {
  readonly width: number;
  readonly height: number;
  readonly channels: 3 | 4;
  /** length = width*height*channels, row-major */
  readonly data: Uint8Array;
}

export function hasAlpha(img: RasterImage): boolean {
  return img.channels === 4;
}

export interface ColorClassification {
  readonly colorName: string;
  readonly isGraphicDesign: boolean;
  readonly isBackgroundASolidColor: boolean;
  readonly hasTranslucidObject: boolean;
}

export interface ColorTarget {
  /** filename/artifact tag only; only `hex` reaches the prompt */
  readonly key: string;
  readonly hex: string;
}

export interface CallTokens {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly images?: number;
}

export interface RecolorResult {
  readonly image: RasterImage;
  readonly prompt: string;
  readonly colorKey: string;
  readonly colorHex: string;
  readonly model: string;
  readonly usage?: CallTokens;
}

export interface PreWhitenResult {
  readonly image: RasterImage;
  readonly prompt: string;
  readonly model: string;
  readonly usage?: CallTokens;
}

export interface SolveOutput {
  readonly rgba8: Uint8Array; // (H*W*4)
  readonly alpha: Uint8Array; // (H*W)
  readonly residual: Float64Array; // (H*W)
  readonly width: number;
  readonly height: number;
  readonly estimatedBackgrounds: Record<string, [number, number, number]>;
}

export interface ExtractionResult {
  readonly rgba: RasterImage;
  readonly alpha: RasterImage;
  readonly estimatedBackgrounds: Record<string, [number, number, number]>;
  readonly classification: ColorClassification;
  readonly checkerPreview: RasterImage | null;
  readonly bluePreview: RasterImage | null;
  readonly fitErrorMap: RasterImage | null;
}
