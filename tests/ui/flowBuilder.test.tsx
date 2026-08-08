import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FlowBuilder } from "@/ui/components/FlowBuilder.tsx";
import { useStore } from "@/ui/store.ts";
import { defaultSettings } from "@/application/settings.ts";

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ settings: defaultSettings(), run: useStore.getState().run });
  useStore.getState().resetRun();
});

describe("FlowBuilder", () => {
  it("forcing a branch updates settings.overrides.forceBranch", () => {
    render(<FlowBuilder />);
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    expect(useStore.getState().settings.overrides.forceBranch).toBe("B");
  });

  it("pinning is_graphic_design writes an override", () => {
    render(<FlowBuilder />);
    fireEvent.click(screen.getByLabelText("pin is_graphic_design"));
    expect(useStore.getState().settings.overrides.classification?.isGraphicDesign).toBe(true);
  });

  it("editing a color target hex flows into settings", () => {
    render(<FlowBuilder />);
    const hexInputs = screen.getAllByDisplayValue(/^#/);
    fireEvent.change(hexInputs[0], { target: { value: "#123456" } });
    expect(useStore.getState().settings.overrides.colorTargets?.[0].hex).toBe("#123456");
  });

  it("toggling a preview updates settings.previews", () => {
    render(<FlowBuilder />);
    fireEvent.click(screen.getByLabelText("toggle checker"));
    expect(useStore.getState().settings.previews.checker).toBe(false);
  });

  it("editing a prompt then reset restores the default", () => {
    render(<FlowBuilder />);
    const ta = screen.getAllByRole("textbox").find((el) => (el as HTMLTextAreaElement).value.includes("change the color"))!;
    fireEvent.change(ta, { target: { value: "custom prompt" } });
    expect(useStore.getState().settings.overrides.prompts?.recolor).toBe("custom prompt");
    fireEvent.click(screen.getAllByText("reset")[0]);
    expect(useStore.getState().settings.overrides.prompts?.recolor).toBeUndefined();
  });
});
