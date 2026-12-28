import { useEffect, useRef, type CSSProperties } from "react";
import { drawRaster } from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";

/** Draws a RasterImage into a canvas that scales to its container (contain). */
export function RasterCanvas({ image, className, style, testId }: { image: RasterImage; className?: string; style?: CSSProperties; testId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawRaster(ref.current, image);
  }, [image]);
  return <canvas ref={ref} data-testid={testId} className={className} style={{ imageRendering: "auto", ...style }} />;
}
