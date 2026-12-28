import { describe, it, expect, vi } from "vitest";
import { withRetry } from "@/adapters/outbound/retry.ts";

describe("withRetry", () => {
  it("retries 429 up to budget then succeeds, surfacing onRetry", async () => {
    let n = 0;
    const onRetry = vi.fn();
    const res = await withRetry(
      async () => {
        if (n++ < 2) throw Object.assign(new Error("rate"), { status: 429 });
        return "ok";
      },
      { budget: 5, onRetry },
    );
    expect(res).toBe("ok");
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-retryable (400)", async () => {
    const fn = vi.fn(async () => { throw Object.assign(new Error("bad"), { status: 400 }); });
    await expect(withRetry(fn, { budget: 3 })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries 500", async () => {
    let n = 0;
    const res = await withRetry(async () => {
      if (n++ === 0) throw Object.assign(new Error("srv"), { status: 503 });
      return 42;
    }, { budget: 3 });
    expect(res).toBe(42);
  });

  it("gives up after budget", async () => {
    const fn = vi.fn(async () => { throw Object.assign(new Error("rate"), { status: 429 }); });
    await expect(withRetry(fn, { budget: 2 })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
