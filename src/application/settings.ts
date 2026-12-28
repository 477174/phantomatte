// PipelineSettings — pure config value object (+ flow-builder overrides).

import type { ColorClassification, ColorTarget } from "@/domain/models.ts";
import type { ForceBranch } from "@/domain/pipeline.ts";
import type { PromptOverrides } from "@/domain/prompts.ts";

export const DEFAULT_COLOR_TARGETS: ColorTarget[] = [
  { key: "light_gray", hex: "#d8d8d8" },
  { key: "dark_gray", hex: "#2A2A2A" },
  { key: "green", hex: "#00b45a" },
  { key: "pink", hex: "#f26fb0" },
];

export interface FlowOverrides {
  /** pin any classifier flag; if all four are pinned the classifier call is skipped */
  classification?: Partial<ColorClassification>;
  forceBranch?: ForceBranch;
  colorTargets?: ColorTarget[];
  prompts?: PromptOverrides;
  imageDetail?: "high" | "low" | "auto";
  retryBudget?: number; // GAP-2, default 3
}

export type ColorNamerProvider = "gemini" | "openai";
export type DecisionProvider = "gemini-decision" | "typesafe-jev";

export interface ProviderSelection {
  colorNamer: ColorNamerProvider;
  flagDecider: DecisionProvider;
}

export interface PipelineSettings {
  colorTargets: ColorTarget[];
  previews: { checker: boolean; blue: boolean; fitError: boolean };
  overrides: FlowOverrides;
  providers: ProviderSelection;
  /** GAP-3: cap of runs kept in IndexedDB */
  runHistoryCap: number;
}

export function defaultSettings(): PipelineSettings {
  return {
    colorTargets: DEFAULT_COLOR_TARGETS,
    previews: { checker: true, blue: true, fitError: true },
    overrides: { forceBranch: "auto", retryBudget: 3 },
    providers: { colorNamer: "gemini", flagDecider: "gemini-decision" },
    runHistoryCap: 20,
  };
}

/** The effective color targets honoring an override. */
export function effectiveTargets(s: PipelineSettings): ColorTarget[] {
  return s.overrides.colorTargets ?? s.colorTargets;
}

/** Merge classifier pins (overrides) on top of the model result, so UI views
 * that depend on the classification update live as pins change and fill in from
 * the model once it resolves. Pins always win. */
export function effectiveClassification(
  o: FlowOverrides,
  fromModel: Partial<ColorClassification> | null | undefined,
): Partial<ColorClassification> {
  return { ...(fromModel ?? {}), ...(o.classification ?? {}) };
}

/** True if every classifier flag is pinned (so we can skip the OpenAI call). */
export function classificationFullyPinned(o: FlowOverrides): o is FlowOverrides & {
  classification: ColorClassification;
} {
  const c = o.classification;
  return (
    !!c &&
    c.colorName !== undefined &&
    c.isGraphicDesign !== undefined &&
    c.isBackgroundASolidColor !== undefined &&
    c.hasTranslucidObject !== undefined
  );
}
