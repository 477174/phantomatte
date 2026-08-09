import { downloadRaster } from "@/ui/lib/raster.ts";
import type { RasterImage } from "@/domain/models.ts";
import { RasterCanvas } from "./RasterCanvas.tsx";

/** An image that offers a download button on hover — every operation output
 * (input, pre-whitened, each recolor variant, previews, final matte) is
 * downloadable this way. */
export function DownloadableImage({
  image,
  filename,
  className,
  canvasClassName,
  testId,
}: {
  image: RasterImage;
  filename: string;
  className?: string;
  canvasClassName?: string;
  testId?: string;
}) {
  return (
    <div className={`group/dl relative flex items-center justify-center ${className ?? ""}`}>
      <RasterCanvas image={image} className={canvasClassName ?? "max-h-full max-w-full object-contain"} testId={testId} />
      <button
        onClick={() => downloadRaster(image, filename)}
        aria-label={`download ${filename}`}
        title={`download ${filename}`}
        className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-md border border-primary/40 bg-primary/90 px-2 py-1 text-[11px] font-medium text-primary-foreground opacity-0 shadow-lg transition-opacity hover:bg-primary group-hover/dl:opacity-100"
      >
        ↓ PNG
      </button>
    </div>
  );
}
