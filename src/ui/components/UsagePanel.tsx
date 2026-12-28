// Live models + token usage + USD cost, per call and overall.

import { useStore } from "@/ui/store.ts";
import { formatUsd, totalCost } from "@/domain/pricing.ts";
import { Info } from "./primitives.tsx";

export function UsagePanel() {
  const { run } = useStore();
  const calls = run.usage;
  const total = totalCost(calls);
  const totalIn = calls.reduce((s, c) => s + c.inputTokens, 0);
  const totalOut = calls.reduce((s, c) => s + c.outputTokens, 0);

  return (
    <div className="flex shrink-0 flex-col gap-1 rounded-lg border border-border bg-card px-3 py-1.5">
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-primary">models & cost</span>
          <Info text="Every Google Gemini, OpenAI, and TypeSafe Jev call made this run, with its model, token usage and estimated USD cost. Decision models emit zero output tokens; image models are billed per output image." />
        </span>
        <span className="ml-auto font-mono text-[11px] text-foreground">
          total <span className="text-primary">{formatUsd(total)}</span>
          <span className="ml-2 text-muted-foreground">· {totalIn}↑ / {totalOut}↓ tok · {calls.length} calls</span>
        </span>
      </div>
      {calls.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto">
          {calls.map((c, i) => (
            <span key={i} className="flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]" title={`${c.provider} · ${c.model}`}>
              <span className="text-muted-foreground">{c.call}</span>
              <span className="text-foreground">{c.model}</span>
              <span className="text-muted-foreground">{c.inputTokens}↑/{c.outputTokens}↓{c.images ? `·${c.images}🖼` : ""}</span>
              <span className="text-primary">{formatUsd(c.costUsd)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
