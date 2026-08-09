// Pure branch policy — reproduces use_cases.py:41 truth table. No IO.

import type { ColorClassification } from "./models.ts";

export const BRANCH2_COLOR = "branco";

export type Branch = "A" | "B";
export type ForceBranch = Branch | "auto";

/**
 * Predict the effective branch WITHOUT running anything, so the UI can update
 * branch-conditional views live as the user forces a branch or pins flags:
 *  - a forced (non-auto) branch wins immediately;
 *  - else, if enough classification is known (from the model result or pins),
 *    apply the same rule as decideBranch;
 *  - else null (undecided until Run).
 */
export function effectiveBranch(
  forceBranch: ForceBranch | undefined,
  classification: Partial<ColorClassification> | null | undefined,
): Branch | null {
  if (forceBranch && forceBranch !== "auto") return forceBranch;
  if (
    classification &&
    classification.isGraphicDesign !== undefined &&
    classification.isBackgroundASolidColor !== undefined
  ) {
    return classification.isGraphicDesign && !classification.isBackgroundASolidColor ? "A" : "B";
  }
  return null;
}

export interface BranchDecision {
  branch: Branch;
  /** which image feeds the recolor stage */
  source: "input" | "prewhiten";
  predominantColor: string;
  isDesign: boolean;
  reason: string;
}

/**
 * Decide Branch A vs B.
 * A: is_graphic_design AND NOT is_background_a_solid_color → recolor the design
 *    directly (source=input, predominant=color_name, is_design=false, no prewhiten).
 * B: everything else → pre-whiten, then recolor onto solid backgrounds
 *    (source=prewhiten, predominant="branco", is_design=true).
 */
export function decideBranch(
  classification: ColorClassification,
  forceBranch: ForceBranch = "auto",
): BranchDecision {
  const autoBranchA =
    classification.isGraphicDesign && !classification.isBackgroundASolidColor;
  const branch: Branch =
    forceBranch === "auto" ? (autoBranchA ? "A" : "B") : forceBranch;

  if (branch === "A") {
    return {
      branch: "A",
      source: "input",
      predominantColor: classification.colorName,
      isDesign: false,
      reason:
        forceBranch === "auto"
          ? "graphic design on a non-solid background → skip pre-whiten, recolor over 4 backgrounds"
          : "branch forced to A",
    };
  }
  return {
    branch: "B",
    source: "prewhiten",
    predominantColor: BRANCH2_COLOR,
    isDesign: true,
    reason:
      forceBranch === "auto"
        ? "not a design-on-nonsolid → pre-whiten first, then recolor over 4 backgrounds"
        : "branch forced to B",
  };
}
