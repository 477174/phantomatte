// Bounded exponential backoff for vendor calls (GAP-2). Retries 429/5xx only;
// 4xx (except 429) fail immediately. Emits a callback per retry.

export interface RetryOpts {
  budget: number; // max attempts total
  onRetry?: (attempt: number, delayMs: number, reason: string) => void;
  signal?: AbortSignal;
}

function statusOf(err: unknown): number | undefined {
  const e = err as { status?: number; statusCode?: number };
  return e?.status ?? e?.statusCode;
}

function isRetryable(err: unknown): boolean {
  const s = statusOf(err);
  if (s === undefined) return false; // network/unknown -> don't blind-retry
  return s === 429 || (s >= 500 && s < 600);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOpts): Promise<T> {
  const budget = Math.max(1, opts.budget);
  let delay = 500;
  for (let attempt = 1; attempt <= budget; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      if (attempt >= budget || !isRetryable(err)) throw err;
      const reason = `status ${statusOf(err)}`;
      opts.onRetry?.(attempt, delay, reason);
      await sleep(delay + Math.random() * 250, opts.signal);
      delay *= 2;
    }
  }
  throw new Error("withRetry: exhausted"); // unreachable
}
