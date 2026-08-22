import { useEffect, useState } from "react";
import { useStore } from "@/ui/store.ts";
import { Button, Dialog } from "./components/primitives.tsx";
import { TooltipProvider } from "./components/tooltip.tsx";
import { KeysDialog } from "./components/KeysDialog.tsx";
import { About } from "./components/About.tsx";
import { PipelineFlow } from "./components/PipelineFlow.tsx";
import { ControlBar } from "./components/ControlBar.tsx";
import { useRunner } from "@/ui/useRunner.ts";
import { EventStream } from "./components/EventStream.tsx";
import { UsagePanel } from "./components/UsagePanel.tsx";
import { LoadingDialog } from "./components/LoadingDialog.tsx";
import { Info, KeyRound, RotateCcw, PlayCircle } from "lucide-react";

export function App() {
  const { hasKeys, run, hydrated, hydrate, resetRun, canResume } = useStore();
  const { resume } = useRunner();
  const [showKeys, setShowKeys] = useState(false);
  const [showAbout, setShowAbout] = useState(false);

  // Restore a persisted session on first mount (survives page reload).
  useEffect(() => { void hydrate(); }, [hydrate]);

  const interrupted = run.phase === "failed" && run.error === "interrupted by page reload";

  return (
    <TooltipProvider delayDuration={150}>
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      <header className="relative flex shrink-0 items-start justify-between gap-4 border-b border-border bg-card/40 px-7 py-5">
        <div className="flex flex-col items-start gap-1.5">
          <img src={`${import.meta.env.BASE_URL}phantomatte_logo.webp`} alt="Phantomatte" width={5665} height={1656} className="block h-[4.5rem] w-auto max-w-none self-start drop-shadow-[0_3px_14px_rgba(59,169,221,0.3)]" />
          <span className="pl-1 text-[13px] text-muted-foreground">
            AI alpha-matte research · frontend-only · BYOK
          </span>
        </div>
        <div className="flex gap-2.5">
          <Button variant="ghost" onClick={() => setShowAbout(true)}><Info className="h-[18px] w-[18px]" /> about</Button>
          <Button variant={hasKeys ? "outline" : "default"} onClick={() => setShowKeys(true)}>
            <KeyRound className="h-[18px] w-[18px]" /> {hasKeys ? "keys ✓" : "add keys"}
          </Button>
        </div>
        <div className="brand-rule pointer-events-none absolute inset-x-0 bottom-0 h-px" aria-hidden />
      </header>

      {interrupted && hydrated && (
        <div className="flex shrink-0 items-center gap-3 border-b border-yellow-500/40 bg-yellow-500/10 px-4 py-1.5 text-xs text-yellow-600 dark:text-yellow-400">
          <Info className="h-4 w-4 shrink-0" />
          <span>
            {canResume()
              ? "A run was interrupted by a page reload. Resume continues from the last completed stage (already-finished steps are reused, not re-billed)."
              : "A run was interrupted by a page reload before any step finished. Reset to start over."}
          </span>
          <div className="ml-auto flex gap-2">
            {canResume() && <Button size="sm" onClick={resume}><PlayCircle className="h-4 w-4" /> Resume</Button>}
            <Button size="sm" variant="outline" onClick={resetRun}><RotateCcw className="h-4 w-4" /> Reset &amp; start over</Button>
          </div>
        </div>
      )}

      <main className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">
        <div className="min-h-0 flex-1">
          <PipelineFlow />
        </div>
        <UsagePanel />
        <EventStream />
      </main>

      <ControlBar />

      <LoadingDialog />

      <Dialog open={showAbout} onClose={() => setShowAbout(false)} title="Phantomatte" className="max-w-md">
        <About />
      </Dialog>

      {showKeys && <KeysDialog onClose={() => setShowKeys(false)} />}
      {!hasKeys && !showKeys && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          <Button className="pointer-events-auto" onClick={() => setShowKeys(true)}>
            Add your OpenAI + Gemini keys to begin
          </Button>
        </div>
      )}
    </div>
    </TooltipProvider>
  );
}
