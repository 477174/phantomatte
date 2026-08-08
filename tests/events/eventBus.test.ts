import { describe, it, expect, vi } from "vitest";
import { EventBus } from "@/events/eventBus.ts";

describe("EventBus", () => {
  it("delivers to typed + wildcard subscribers and unsubscribes", () => {
    const bus = new EventBus();
    const typed = vi.fn();
    const wild = vi.fn();
    const off = bus.on("SolveStarted", typed);
    bus.on("*", wild);
    bus.emit({ type: "SolveStarted", runId: "r" });
    expect(typed).toHaveBeenCalledTimes(1);
    expect(wild).toHaveBeenCalledTimes(1);
    off();
    bus.emit({ type: "SolveStarted", runId: "r" });
    expect(typed).toHaveBeenCalledTimes(1); // not called again
    expect(wild).toHaveBeenCalledTimes(2);
  });
});
