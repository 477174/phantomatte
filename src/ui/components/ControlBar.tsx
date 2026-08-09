// Compact bottom control bar: upload, run/cancel, open flow-builder & inspector.

import { useRef, useState } from "react";
import { useStore } from "@/ui/store.ts";
import { decodeFile, useRunner } from "@/ui/useRunner.ts";
import { Button } from "./primitives.tsx";

export function ControlBar({ onOpenFlow, onOpenInspector }: { onOpenFlow: () => void; onOpenInspector: () => void }) {
  const { inputImage, setInputImage, hasKeys, run } = useStore();
  const { run: doRun, cancel } = useRunner();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    setName(file.name);
    setErr("");
    try {
      setInputImage(await decodeFile(file));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="flex items-center gap-3 border-t border-border bg-card px-4 py-2">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        aria-label="image file input"
        className="sr-only absolute h-px w-px overflow-hidden"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
        {name ? `${name} · ${inputImage?.width}×${inputImage?.height}` : "Choose image"}
      </Button>

      <Button size="sm" disabled={!inputImage || !hasKeys || run.running} onClick={doRun}>
        {run.running ? "Running…" : "Run pipeline"}
      </Button>
      {run.running && <Button size="sm" variant="destructive" onClick={cancel}>Cancel</Button>}

      {run.running && (
        <div className="h-1 w-40 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(run.solveFraction * 100)}%` }} />
        </div>
      )}

      {err && <span className="text-xs text-destructive">decode failed: {err}</span>}
      {!hasKeys && <span className="text-xs text-destructive">add API keys to run</span>}
      {run.cancelled && <span className="text-xs text-yellow-500">cancelled</span>}
      {run.error && <span className="text-xs text-destructive">failed: {run.failedStage}</span>}

      <div className="ml-auto flex gap-2">
        <Button size="sm" variant="ghost" onClick={onOpenFlow}>⚙ Flow</Button>
        <Button size="sm" variant="ghost" onClick={onOpenInspector}>🔬 Inspector</Button>
      </div>
    </div>
  );
}
