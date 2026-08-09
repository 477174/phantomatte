// The event pipeline, inline — a horizontal live stream of emitted events.

import { useStore } from "@/ui/store.ts";

export function EventStream() {
  const { run } = useStore();
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-t border-border bg-card px-3 py-1.5">
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">events</span>
      {run.events.length === 0 ? (
        <span className="text-[10px] text-muted-foreground">— pipeline events stream here in realtime —</span>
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
            {e.type.replace(/^Pipeline|Started$|Completed$/g, "") || e.type}
            {e.detail ? ` ${e.detail}` : ""}
          </span>
        ))
      )}
    </div>
  );
}
