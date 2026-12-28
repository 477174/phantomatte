import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { KeysDialog } from "@/ui/components/KeysDialog.tsx";
import { useStore } from "@/ui/store.ts";
import { defaultSettings } from "@/application/settings.ts";

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ settings: defaultSettings() });
  useStore.getState().clearKeys();
});

describe("KeysDialog", () => {
  it("saves with only a Gemini key in default Google-only mode", () => {
    render(<KeysDialog />);
    const save = screen.getByText("Save keys") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Gemini API key/i), { target: { value: "AIza-test" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(useStore.getState().hasKeys).toBe(true);
    expect(JSON.parse(localStorage.getItem("phantomatte.keys")!).gemini).toBe("AIza-test");
  });

  it("clear empties all keys", () => {
    useStore.getState().setKeys({ openai: "a", gemini: "b", typesafe: "c" });
    render(<KeysDialog />);
    fireEvent.click(screen.getByText("Clear"));
    expect(useStore.getState().hasKeys).toBe(false);
  });

  it("requires OpenAI key when OpenAI color naming is selected", () => {
    render(<KeysDialog />);
    fireEvent.change(screen.getByLabelText(/Gemini API key/i), { target: { value: "AIza-test" } });
    const save = screen.getByText("Save keys") as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "OpenAI gpt-5-nano" }));
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/OpenAI API key/i), { target: { value: "sk-test" } });
    expect(save.disabled).toBe(false);
  });

  it("requires TypeSafe key when TypeSafe Jev is selected", () => {
    render(<KeysDialog />);
    fireEvent.change(screen.getByLabelText(/Gemini API key/i), { target: { value: "AIza-test" } });
    const save = screen.getByText("Save keys") as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "TypeSafe Jev 1.16" }));
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/TypeSafe API key/i), { target: { value: "ts-test" } });
    expect(save.disabled).toBe(false);
  });
});
