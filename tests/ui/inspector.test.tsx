import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { Inspector } from "@/ui/components/Inspector.tsx";
import { useStore } from "@/ui/store.ts";

beforeEach(() => useStore.getState().resetRun());

describe("Inspector", () => {
  it("renders events from the store into the timeline", () => {
    useStore.getState().applyEvent({ type: "PipelineStarted", runId: "r", imageId: "t" });
    useStore.getState().applyEvent({
      type: "ClassificationCompleted",
      runId: "r",
      classification: { colorName: "azul", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false },
      rawArguments: { color_name: "azul" },
      prompt: "developer prompt",
    });
    render(<Inspector />);
    expect(screen.getByText("PipelineStarted")).toBeInTheDocument();
    expect(screen.getByText("azul")).toBeInTheDocument();
    expect(screen.getByText("developer prompt sent")).toBeInTheDocument();
  });

  it("shows estimated background swatches with hex", () => {
    useStore.getState().applyEvent({
      type: "SolveCompleted",
      runId: "r",
      solveOutput: {
        rgba8: new Uint8Array(4), alpha: new Uint8Array(1), residual: new Float64Array(1),
        width: 1, height: 1, estimatedBackgrounds: { light_gray: [216, 216, 216] },
      },
    });
    render(<Inspector />);
    expect(screen.getByText("#d8d8d8")).toBeInTheDocument();
  });
});
