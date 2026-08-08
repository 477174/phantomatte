import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { KeysDialog } from "@/ui/components/KeysDialog.tsx";
import { useStore } from "@/ui/store.ts";

beforeEach(() => {
  localStorage.clear();
  useStore.getState().clearKeys();
});

describe("KeysDialog", () => {
  it("persists keys to localStorage and flips hasKeys", () => {
    render(<KeysDialog />);
    fireEvent.change(screen.getByLabelText("OpenAI API key"), { target: { value: "sk-test" } });
    fireEvent.change(screen.getByLabelText("Gemini API key"), { target: { value: "AIza-test" } });
    fireEvent.click(screen.getByText("Save keys"));
    expect(useStore.getState().hasKeys).toBe(true);
    expect(JSON.parse(localStorage.getItem("phantomatte.keys")!).openai).toBe("sk-test");
  });

  it("clear empties the keys", () => {
    useStore.getState().setKeys({ openai: "a", gemini: "b" });
    render(<KeysDialog />);
    fireEvent.click(screen.getByText("Clear"));
    expect(useStore.getState().hasKeys).toBe(false);
  });

  it("save disabled until both keys present", () => {
    render(<KeysDialog />);
    const save = screen.getByText("Save keys") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("OpenAI API key"), { target: { value: "x" } });
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Gemini API key"), { target: { value: "y" } });
    expect(save.disabled).toBe(false);
  });
});
