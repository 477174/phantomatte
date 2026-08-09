import { useState } from "react";
import { useStore } from "@/ui/store.ts";
import { Button, Dialog } from "./components/primitives.tsx";
import { TooltipProvider } from "./components/tooltip.tsx";
import { KeysDialog } from "./components/KeysDialog.tsx";
import { About } from "./components/About.tsx";
import { PipelineFlow } from "./components/PipelineFlow.tsx";
import { ControlBar } from "./components/ControlBar.tsx";
import { EventStream } from "./components/EventStream.tsx";
import { UsagePanel } from "./components/UsagePanel.tsx";

export function App() {
  const { hasKeys } = useStore();
  const [showKeys, setShowKeys] = useState(false);
  const [showAbout, setShowAbout] = useState(false);

  return (
    <TooltipProvider delayDuration={150}>
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      <header className="flex shrink-0 items-center gap-4 border-b border-border px-5 py-3">
        <img src={`${import.meta.env.BASE_URL}phantomatte_logo.webp`} alt="Phantomatte" className="h-12 w-auto" />
        <span className="hidden text-xs text-muted-foreground sm:inline">
          AI alpha-matte research · frontend-only · BYOK
        </span>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setShowAbout(true)}>about</Button>
          <Button size="sm" variant="outline" onClick={() => setShowKeys(true)}>{hasKeys ? "keys ✓" : "add keys"}</Button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">
        <div className="min-h-0 flex-1">
          <PipelineFlow />
        </div>
        <UsagePanel />
        <EventStream />
      </main>

      <ControlBar />

      <Dialog open={showAbout} onClose={() => setShowAbout(false)} title="About Phantomatte" className="max-w-2xl">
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
