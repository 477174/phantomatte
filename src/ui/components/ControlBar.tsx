// Minimal run bar: run / cancel + live progress + download. Config lives in the
// pipeline blocks; the event stream is its own strip.

import { useStore } from "@/ui/store.ts";
import { useRunner } from "@/ui/useRunner.ts";
import { rasterToUrl } from "@/ui/lib/raster.ts";
import { Button } from "./primitives.tsx";
import { Play, PlayCircle, RotateCcw, Square, Download, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";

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
    <div className="relative flex flex-wrap items-center gap-3 border-t border-border bg-card px-4 py-1.5">
      <div className="brand-rule pointer-events-none absolute inset-x-0 top-0 h-px opacity-70" aria-hidden />
      {/* Run is ONLY available in idle. While running → Cancel. When settled the
          run is frozen — the only action is Reset, which clears the session and
          returns to idle ("Run pipeline again"). */}
      {settled ? (
        <>
          {resumable && (
            <Button size="sm" onClick={doResume}><PlayCircle className="h-4 w-4" /> Resume (reuses completed stages)</Button>
          )}
          <Button size="sm" variant={resumable ? "outline" : "default"} onClick={resetRun}><RotateCcw className="h-4 w-4" /> Reset (Run pipeline again)</Button>
        </>
      ) : (
        <Button size="sm" disabled={!inputImage || !hasKeys || run.running} onClick={doRun}>
          {run.running ? <><Loader2 className="h-4 w-4 animate-spin" /> Running…</> : <><Play className="h-4 w-4" /> Run pipeline</>}
        </Button>
      )}
      {run.running && <Button size="sm" variant="destructive" onClick={cancel}><Square className="h-3.5 w-3.5" /> Cancel</Button>}
      {run.running && (
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round(run.solveFraction * 100)}%` }} />
        </div>
      )}
      {!inputImage && <span className="text-xs text-muted-foreground">choose an image in block 1</span>}
      {inputImage && !hasKeys && <span className="text-xs text-destructive">add API keys to run</span>}
      {run.phase === "done" && <span className="flex items-center gap-1 text-xs text-primary"><CheckCircle2 className="h-3.5 w-3.5" /> complete — frozen until reset</span>}
      {run.cancelled && <span className="flex items-center gap-1 text-xs text-yellow-500"><AlertTriangle className="h-3.5 w-3.5" /> cancelled — reset to run again</span>}
      {run.error && !run.cancelled && <span className="flex items-center gap-1 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5" /> failed at {run.failedStage} — reset to run again</span>}
      {run.result && (
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="default" onClick={() => download("rgba")}><Download className="h-4 w-4" /> RGBA</Button>
          <Button size="sm" variant="outline" onClick={() => download("alpha")}><Download className="h-4 w-4" /> Alpha</Button>
        </div>
      )}
    </div>
  );
}
