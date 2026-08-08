import { useEffect, useRef } from "react";
import { drawRaster } from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";

export function VariantThumb({ image }: { image: RasterImage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawRaster(ref.current, image);
  }, [image]);
  return <canvas ref={ref} className="w-full rounded border border-border object-contain" />;
}
