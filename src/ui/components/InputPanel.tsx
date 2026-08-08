import { useRef, useState } from "react";
import { useStore } from "@/ui/store.ts";
import { decodeFile, useRunner } from "@/ui/useRunner.ts";
import { Button, Card, CardContent } from "./primitives.tsx";

export function InputPanel() {
  const { inputImage, setInputImage, hasKeys, run } = useStore();
  const { run: doRun, cancel } = useRunner();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string>("");

  const [err, setErr] = useState<string>("");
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
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div
          className="flex h-28 cursor-pointer items-center justify-center rounded-lg border border-dashed border-border text-center text-xs text-muted-foreground hover:border-primary/50"
          onClick={() => fileRef.current?.click()}
          onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}
          onDragOver={(e) => e.preventDefault()}
          role="button"
          aria-label="upload image"
        >
          {name ? `${name} · ${inputImage?.width}×${inputImage?.height}` : "Drop or click to choose an image"}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          aria-label="image file input"
          className="sr-only absolute h-px w-px overflow-hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <div className="flex gap-2">
          <Button className="flex-1" disabled={!inputImage || !hasKeys || run.running} onClick={doRun}>
            {run.running ? "Running…" : "Run pipeline"}
          </Button>
          {run.running && <Button variant="destructive" onClick={cancel}>Cancel</Button>}
        </div>
        {err && <p className="text-xs text-destructive">decode failed: {err}</p>}
        {!hasKeys && <p className="text-xs text-destructive">Add your API keys to run.</p>}
      </CardContent>
    </Card>
  );
}
