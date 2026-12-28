// Pure cost model. Token counts come from the real API responses; the per-model
// rates below are ESTIMATES (USD) you can adjust. Image models are often billed
// per output image, so we support a per-image component too.

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  /** output images (for per-image image-model billing) */
  images?: number;
}

export type ProviderId = "openai" | "gemini" | "typesafe";

export interface CallUsage extends TokenUsage {
  provider: ProviderId;
  model: string;
  /** which pipeline call produced it, e.g. "classify.color" | "classify.flags" | "pre_whiten" | "recolor.green" */
  call: string;
  costUsd: number;
}

/** USD per 1,000,000 tokens (+ optional USD per output image). ESTIMATES. */
export interface Rate {
  inputPer1M: number;
  outputPer1M: number;
  perImage?: number;
}

export const PRICING: Record<string, Rate> = {
  // Natural-language predominant color namers
  "gpt-5-nano": { inputPer1M: 0.05, outputPer1M: 0.4 },
  "gpt-4o-mini": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "gemini-3.5-flash-lite": { inputPer1M: 0.3, outputPer1M: 2.5 },
  "gemini-2.5-flash-lite": { inputPer1M: 0.1, outputPer1M: 0.4 },
  // System-One decision models (zero output tokens)
  "gemini-decision-2": { inputPer1M: 0.1, outputPer1M: 0 },
  "jev-1.16.0": { inputPer1M: 0.042, outputPer1M: 0 },
  "jev-latest": { inputPer1M: 0.042, outputPer1M: 0 },
  // Gemini image editing — billed per output image
  "gemini-3.1-flash-image": { inputPer1M: 0, outputPer1M: 0, perImage: 0.039 },
  "gemini-2.5-flash-image": { inputPer1M: 0, outputPer1M: 0, perImage: 0.039 },
};

/** Fallback rate when a model isn't in the table (keeps cost from being wrong-silent). */
export const UNKNOWN_RATE: Rate = { inputPer1M: 0, outputPer1M: 0 };

export function rateFor(model: string): Rate {
  return PRICING[model] ?? UNKNOWN_RATE;
}

export function costOf(model: string, usage: TokenUsage): number {
  const r = rateFor(model);
  return (
    (usage.inputTokens / 1e6) * r.inputPer1M +
    (usage.outputTokens / 1e6) * r.outputPer1M +
    (usage.images ?? 0) * (r.perImage ?? 0)
  );
}

export function totalCost(calls: CallUsage[]): number {
  return calls.reduce((sum, c) => sum + c.costUsd, 0);
}

export function formatUsd(v: number): string {
  if (v === 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}
