// The event pipeline, inline — a live horizontal stream of the events the use
// case emits as it runs. Explained + bound as a labelled panel.

import { useStore } from "@/ui/store.ts";
import { Info } from "./primitives.tsx";

export function EventStream() {
  const { run } = useStore();
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-primary">event pipeline</span>
        <Info text="Every stage the engine goes through emits a typed event in real time. This is the actual event stream that drives the UI — read left to right." />
      </span>
      <div className="flex flex-1 items-center gap-1 overflow-x-auto">
        {run.events.length === 0 ? (
          <span className="text-[10px] text-muted-foreground">— events appear here in real time while the pipeline runs —</span>
        ) : (
          run.events.map((e, i) => (
            <span
              key={i}
              className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                e.type === "PipelineFailed"
                  ? "bg-destructive/20 text-destructive"
                  : e.type === "PipelineCancelled"
                    ? "bg-yellow-500/20 text-yellow-500"
                    : e.type === "PipelineCompleted"
                      ? "bg-primary/20 text-primary"
                      : "bg-muted text-muted-foreground"
              }`}
              title={e.detail}
            >
              {e.type}
              {e.detail ? ` · ${e.detail}` : ""}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
