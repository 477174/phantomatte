// Minimal run bar: run / cancel + live progress + download. Config lives in the
// pipeline blocks; the event stream is its own strip.

import { useStore } from "@/ui/store.ts";
import { useRunner } from "@/ui/useRunner.ts";
import { rasterToUrl } from "@/ui/lib/raster.ts";
import { Button } from "./primitives.tsx";

export function ControlBar() {
  const { inputImage, hasKeys, run, resetRun, canResume } = useStore();
  const { run: doRun, resume: doResume, cancel } = useRunner();
  const settled = run.phase === "done" || run.phase === "failed" || run.phase === "cancelled";
  const resumable = canResume();

  async function download(kind: "rgba" | "alpha") {
    const img = kind === "rgba" ? run.result?.rgba : run.result?.alpha;
    if (!img) return;
    const url = await rasterToUrl(img);
    const a = document.createElement("a");
    a.href = url;
    a.download = `phantomatte-${kind}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex items-center gap-3 border-t border-border bg-card px-4 py-1.5">
      {/* Run is ONLY available in idle. While running → Cancel. When settled the
          run is frozen — the only action is Reset, which clears the session and
          returns to idle ("Run pipeline again"). */}
      {settled ? (
        <>
          {resumable && (
            <Button size="sm" onClick={doResume}>Resume (reuses completed stages)</Button>
          )}
          <Button size="sm" variant={resumable ? "outline" : "default"} onClick={resetRun}>Reset (Run pipeline again)</Button>
        </>
      ) : (
        <Button size="sm" disabled={!inputImage || !hasKeys || run.running} onClick={doRun}>
          {run.running ? "Running…" : "Run pipeline"}
        </Button>
      )}
      {run.running && <Button size="sm" variant="destructive" onClick={cancel}>Cancel</Button>}
      {run.running && (
        <div className="h-1 w-40 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(run.solveFraction * 100)}%` }} />
        </div>
      )}
      {!inputImage && <span className="text-xs text-muted-foreground">choose an image in block 1</span>}
      {inputImage && !hasKeys && <span className="text-xs text-destructive">add API keys to run</span>}
      {run.phase === "done" && <span className="text-xs text-primary">complete — frozen until reset</span>}
      {run.cancelled && <span className="text-xs text-yellow-500">cancelled — reset to run again</span>}
      {run.error && <span className="text-xs text-destructive">failed at {run.failedStage} — reset to run again</span>}
      {run.result && (
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => download("rgba")}>↓ RGBA</Button>
          <Button size="sm" variant="outline" onClick={() => download("alpha")}>↓ Alpha</Button>
        </div>
      )}
    </div>
  );
}
