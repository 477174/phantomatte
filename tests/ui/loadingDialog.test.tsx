import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LoadingDialog } from "@/ui/components/LoadingDialog.tsx";
import { useStore } from "@/ui/store.ts";

beforeEach(() => {
  useStore.setState({ hydration: { status: "idle", done: 0, total: 0, current: null } });
});

describe("LoadingDialog", () => {
  it("renders nothing when not loading", () => {
    const { container } = render(<LoadingDialog />);
    expect(container.firstChild).toBeNull();
  });

  it("shows a spinner, WHAT is loading, progress, and a Cancel button while loading", () => {
    useStore.setState({ hydration: { status: "loading", done: 1, total: 8, current: "recolor · green" } });
    render(<LoadingDialog />);
    expect(screen.getByTestId("loading-dialog")).toBeInTheDocument();
    // describes what it is actually loading
    expect(screen.getByText(/Decoding recolor · green/i)).toBeInTheDocument();
    // progress
    expect(screen.getByTestId("loading-progress")).toHaveTextContent("1 / 8 images");
    // cancel button present
    expect(screen.getByTestId("loading-cancel")).toBeInTheDocument();
  });

  it("Cancel calls cancelHydration", () => {
    let cancelled = false;
    useStore.setState({
      hydration: { status: "loading", done: 0, total: 4, current: "input image" },
      cancelHydration: () => { cancelled = true; },
    });
    render(<LoadingDialog />);
    fireEvent.click(screen.getByTestId("loading-cancel"));
    expect(cancelled).toBe(true);
  });

  it("disappears once hydration is cancelled/idle", () => {
    useStore.setState({ hydration: { status: "cancelled", done: 0, total: 4, current: null } });
    const { container } = render(<LoadingDialog />);
    expect(container.firstChild).toBeNull();
  });
});
