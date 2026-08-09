// Typed pipeline events (event-driven layer). The use case emits; the UI subscribes.

import type {
  ColorClassification,
  ColorTarget,
  ExtractionResult,
  RasterImage,
  SolveOutput,
} from "@/domain/models.ts";
import type { Branch } from "@/domain/pipeline.ts";

export type PreviewKind = "checker" | "blue" | "fitError";
export type Stage =
  | "classification"
  | "branch"
  | "prewhiten"
  | "recolor"
  | "solve"
  | "previews";

export type PipelineEvent =
  | { type: "PipelineStarted"; runId: string; imageId: string }
  | { type: "ClassificationStarted"; runId: string }
  | { type: "ClassificationCompleted"; runId: string; classification: ColorClassification; rawArguments: unknown; prompt: string }
  | { type: "BranchSelected"; runId: string; branch: Branch; effectiveColor: string; isDesign: boolean; reason: string }
  | { type: "PreWhitenStarted"; runId: string; prompt: string }
  | { type: "PreWhitenCompleted"; runId: string; image: RasterImage; prompt: string }
  | { type: "RecolorStarted"; runId: string; target: ColorTarget }
  | { type: "RecolorCompleted"; runId: string; target: ColorTarget; image: RasterImage; prompt: string }
  | { type: "SolveStarted"; runId: string }
  | { type: "SolveProgress"; runId: string; fraction: number }
  | { type: "SolveCompleted"; runId: string; solveOutput: SolveOutput }
  | { type: "PreviewRendered"; runId: string; kind: PreviewKind; image: RasterImage }
  | { type: "PipelineCompleted"; runId: string; result: ExtractionResult }
  | { type: "PipelineFailed"; runId: string; stage: Stage; error: string }
  | { type: "PipelineCancelled"; runId: string; stage: Stage }
  | { type: "ProviderRetry"; runId: string; stage: Stage; attempt: number; delayMs: number; reason: string }
  | { type: "CallUsage"; runId: string; usage: import("@/domain/pricing.ts").CallUsage };

export type PipelineEventType = PipelineEvent["type"];
