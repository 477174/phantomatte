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

  // ---- editable experiment levers ----
  it("classify: pinning a flag writes an override (editable lever)", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByLabelText("pin graphic design"));
    expect(useStore.getState().settings.overrides.classification?.isGraphicDesign).toBe(true);
  });

  it("branch: forcing a branch updates settings (editable lever)", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(useStore.getState().settings.overrides.forceBranch).toBe("B");
  });

  // ---- read-only exposure (NOT editable) ----
  it("background colors are shown read-only (no color inputs)", () => {
    const { container } = render(<PipelineFlow />);
    expect(container.querySelectorAll('input[type="color"]').length).toBe(0);
    // the 4 hexes are visible as text
    expect(screen.getByText("#d8d8d8")).toBeInTheDocument();
    expect(screen.getByText("#00b45a")).toBeInTheDocument();
  });

  it("allows toggling color naming and flag decision providers", () => {
    render(<PipelineFlow />);
    fireEvent.click(screen.getByRole("button", { name: "OpenAI" }));
    fireEvent.click(screen.getByRole("button", { name: "TypeSafe Jev" }));
    expect(useStore.getState().settings.providers.colorNamer).toBe("openai");
    expect(useStore.getState().settings.providers.flagDecider).toBe("typesafe-jev");
  });

  it("exposes the color prompt, 3 decision questions, pre-whiten, and chosen recolor prompts read-only", () => {
    render(<PipelineFlow />);
    expect(screen.getByText(/Analyze the image and tell me the predominant color/)).toBeInTheDocument();
    expect(screen.getByText(/Is this image a graphic design/)).toBeInTheDocument();
    expect(screen.getByText(/Is the background behind the main subject a single uniform flat solid color/)).toBeInTheDocument();
    expect(screen.getByText(/Does the main subject contain any translucent/)).toBeInTheDocument();
    // pre-whiten prompt (resolved) is shown
    expect(screen.getByText(/Remove the background and let a png checkered/)).toBeInTheDocument();
    // before a run, no branch → design recolor template with each concrete hex substituted
    expect(screen.getByText(/Change the background to #d8d8d8 opaque/)).toBeInTheDocument();
    expect(screen.getByText(/Change the background to #f26fb0 opaque/)).toBeInTheDocument();
  });

  // ---- realtime results ----
  it("auto-fills the classify controls with the model result (control IS the result)", () => {
    useStore.getState().applyEvent({
      type: "ClassificationCompleted",
      runId: "r",
      classification: { colorName: "azul", isGraphicDesign: true, isBackgroundASolidColor: false, hasTranslucidObject: false },
      rawArguments: { color_name: "azul" },
      prompt: "p",
    });
    render(<PipelineFlow />);
    // color_name control is filled from the model
    expect(screen.getByDisplayValue("azul")).toBeInTheDocument();
    // "from model" tags appear
    expect(screen.getAllByText("from model").length).toBeGreaterThan(0);
    expect(screen.getByText("raw model output")).toBeInTheDocument();
  });

  it("reflects the selected branch in the control + shows the reason", () => {
    useStore.getState().applyEvent({ type: "BranchSelected", runId: "r", branch: "B", effectiveColor: "branco", isDesign: true, reason: "why" });
    render(<PipelineFlow />);
    // the branch reason is shown inline
    expect(screen.getByText("why")).toBeInTheDocument();
    // the B button shows the resolved check
    expect(screen.getByRole("button", { name: /B ✓/ })).toBeInTheDocument();
  });

  it("shows estimated backgrounds inline after solve", () => {
    useStore.getState().applyEvent({
      type: "SolveCompleted",
      runId: "r",
      solveOutput: { rgba8: new Uint8Array(4), alpha: new Uint8Array(1), residual: new Float64Array(1), width: 1, height: 1, estimatedBackgrounds: { light_gray: [216, 216, 216] } },
    });
    const { container } = render(<PipelineFlow />);
    expect(within(container).getAllByTitle(/light_gray #d8d8d8/i).length).toBeGreaterThan(0);
  });
});
