import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { PipelineFlow } from "@/ui/components/PipelineFlow.tsx";
import { useStore } from "@/ui/store.ts";
import { defaultSettings } from "@/application/settings.ts";

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ settings: defaultSettings() });
  useStore.getState().resetRun();
});

describe("PipelineFlow — merged manager + realtime + config", () => {
  it("renders the 4 connected blocks", () => {
    render(<PipelineFlow />);
    expect(screen.getByText("Input")).toBeInTheDocument();
    expect(screen.getByText("Classify")).toBeInTheDocument();
    expect(screen.getByText("Branch")).toBeInTheDocument();
    expect(screen.getByText("Recolor → Matte")).toBeInTheDocument();
  });

  it("classify block: forcing pins writes overrides (config lives inline)", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByLabelText("pin graphic design"));
    expect(useStore.getState().settings.overrides.classification?.isGraphicDesign).toBe(true);
  });

  it("branch block: forcing a branch updates settings inline", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(useStore.getState().settings.overrides.forceBranch).toBe("B");
  });

  it("center block: editing a background hex flows into settings inline", () => {
    const { container } = render(<PipelineFlow />);
    const colorInputs = container.querySelectorAll('input[type="color"]');
    fireEvent.change(colorInputs[0], { target: { value: "#123456" } });
    expect(useStore.getState().settings.overrides.colorTargets?.[0].hex).toBe("#123456");
  });

  it("center block: toggling a preview updates settings inline", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByLabelText("toggle checker"));
    expect(useStore.getState().settings.previews.checker).toBe(false);
  });

  it("shows realtime classification result inside the classify block", () => {
    useStore.getState().applyEvent({
      type: "ClassificationCompleted",
      runId: "r",
      classification: { colorName: "azul", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false },
      rawArguments: { color_name: "azul" },
      prompt: "p",
    });
    render(<PipelineFlow />);
    expect(screen.getByText("azul")).toBeInTheDocument();
    expect(screen.getByText("raw tool args")).toBeInTheDocument();
  });

  it("shows the selected branch inline", () => {
    useStore.getState().applyEvent({ type: "BranchSelected", runId: "r", branch: "B", effectiveColor: "branco", isDesign: true, reason: "why" });
    render(<PipelineFlow />);
    // the big branch letter (4xl) is the result display
    expect(screen.getByText("B", { selector: "div.text-4xl" })).toBeInTheDocument();
    expect(screen.getByText("why")).toBeInTheDocument();
  });

  it("shows estimated backgrounds inline after solve", () => {
    useStore.getState().applyEvent({
      type: "SolveCompleted",
      runId: "r",
      solveOutput: { rgba8: new Uint8Array(4), alpha: new Uint8Array(1), residual: new Float64Array(1), width: 1, height: 1, estimatedBackgrounds: { light_gray: [216, 216, 216] } },
    });
    const { container } = render(<PipelineFlow />);
    // swatch present with the estimated hex title (at least one)
    expect(within(container).getAllByTitle(/light_gray #d8d8d8/i).length).toBeGreaterThan(0);
  });
});
