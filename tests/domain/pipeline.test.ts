import { describe, it, expect } from "vitest";
import { decideBranch, BRANCH2_COLOR } from "@/domain/pipeline.ts";
import type { ColorClassification } from "@/domain/models.ts";

function clf(over: Partial<ColorClassification> = {}): ColorClassification {
  return {
    colorName: "azul",
    isGraphicDesign: false,
    isBackgroundASolidColor: false,
    hasTranslucidObject: false,
    ...over,
  };
}

describe("decideBranch truth table", () => {
  // Branch A only when design AND non-solid
  it("A: design + non-solid", () => {
    const d = decideBranch(clf({ isGraphicDesign: true, isBackgroundASolidColor: false }));
    expect(d.branch).toBe("A");
    expect(d.source).toBe("input");
    expect(d.isDesign).toBe(false);
    expect(d.predominantColor).toBe("azul");
  });

  for (const [gd, solid] of [
    [true, true],
    [false, true],
    [false, false],
  ] as const) {
    it(`B: design=${gd} solid=${solid}`, () => {
      const d = decideBranch(clf({ isGraphicDesign: gd, isBackgroundASolidColor: solid }));
      expect(d.branch).toBe("B");
      expect(d.source).toBe("prewhiten");
      expect(d.isDesign).toBe(true);
      expect(d.predominantColor).toBe(BRANCH2_COLOR);
    });
  }

  it("forceBranch overrides auto", () => {
    expect(decideBranch(clf({ isGraphicDesign: true }), "B").branch).toBe("B");
    expect(decideBranch(clf({ isBackgroundASolidColor: true }), "A").branch).toBe("A");
  });
});
