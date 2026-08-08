import { useState } from "react";
import { useStore } from "@/ui/store.ts";
import { Button } from "./components/primitives.tsx";
import { KeysDialog } from "./components/KeysDialog.tsx";
import { FlowBuilder } from "./components/FlowBuilder.tsx";
import { CanvasView } from "./components/CanvasView.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { InputPanel } from "./components/InputPanel.tsx";
import { About } from "./components/About.tsx";

export function App() {
  const { hasKeys } = useStore();
  const [showKeys, setShowKeys] = useState(false);
  const [showAbout, setShowAbout] = useState(false);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <h1 className="font-mono text-sm font-semibold tracking-tight">
          phantomatte<span className="text-primary">.</span>
        </h1>
        <span className="text-xs text-muted-foreground">AI alpha-matte research · frontend-only · BYOK</span>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setShowAbout((v) => !v)}>
            {showAbout ? "workbench" : "about"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowKeys(true)}>
            {hasKeys ? "keys ✓" : "add keys"}
          </Button>
        </div>
      </header>

      {showAbout ? (
        <main className="mx-auto w-full max-w-3xl p-6">
          <About />
        </main>
      ) : (
        <main className="grid flex-1 gap-3 p-3 lg:grid-cols-[340px_1fr_360px]">
          <section className="flex flex-col gap-3 overflow-auto">
            <InputPanel />
            <FlowBuilder />
          </section>
          <section className="min-h-[60vh]">
            <CanvasView />
          </section>
          <section className="overflow-auto">
            <Inspector />
          </section>
        </main>
      )}

      {showKeys && <KeysDialog onClose={() => setShowKeys(false)} />}
      {!hasKeys && !showKeys && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2">
          <Button onClick={() => setShowKeys(true)}>Add your OpenAI + Gemini keys to begin</Button>
        </div>
      )}
    </div>
  );
}
