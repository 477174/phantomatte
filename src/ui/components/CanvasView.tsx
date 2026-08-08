import { useEffect, useRef, useState } from "react";
import { useStore } from "@/ui/store.ts";
import { drawRaster, rasterToUrl } from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";
import { Badge, Button } from "./primitives.tsx";

type Layer = "checker" | "rgba" | "alpha" | "blue" | "fitError" | "input";

export function CanvasView() {
  const { run, inputImage } = useStore();
  const [layer, setLayer] = useState<Layer>("checker");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const result = run.result;
  const layers: Record<Layer, RasterImage | null> = {
    input: inputImage,
    checker: result?.checkerPreview ?? null,
    rgba: result?.rgba ?? null,
    alpha: result?.alpha ?? null,
    blue: result?.bluePreview ?? null,
    fitError: result?.fitErrorMap ?? null,
  };
  const current = layers[layer] ?? layers.input;

  useEffect(() => {
    if (canvasRef.current && current) drawRaster(canvasRef.current, current);
  }, [current]);

  const available = (Object.keys(layers) as Layer[]).filter((l) => layers[l]);

  async function download(img: RasterImage | null, name: string) {
    if (!img) return;
    const url = await rasterToUrl(img);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {available.map((l) => (
          <Button key={l} size="sm" variant={layer === l ? "default" : "outline"} onClick={() => setLayer(l)}>
            {l}
          </Button>
        ))}
        {run.running && <Badge className="text-primary border-primary/40">solving {Math.round(run.solveFraction * 100)}%</Badge>}
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" disabled={!result} onClick={() => download(result?.rgba ?? null, "phantomatte-rgba.png")}>
            ↓ RGBA
          </Button>
          <Button size="sm" variant="outline" disabled={!result} onClick={() => download(result?.alpha ?? null, "phantomatte-alpha.png")}>
            ↓ Alpha
          </Button>
        </div>
      </div>
      <div className="checker flex flex-1 items-center justify-center overflow-auto rounded-lg border border-border p-4">
        {current ? (
          <canvas ref={canvasRef} data-testid="result-canvas" className="max-h-full max-w-full object-contain" />
        ) : (
          <p className="text-sm text-muted-foreground">Drop an image and press Run.</p>
        )}
      </div>
    </div>
  );
}
