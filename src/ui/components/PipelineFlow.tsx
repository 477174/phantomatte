// Horizontal pipeline: connected blocks with arrows. Results render INSIDE the
// blocks. The center stage overlaps the recolor variants (opacity split by
// count) and resolves to the final matte over a checker at the end.

import type { ReactNode } from "react";
import { useStore } from "@/ui/store.ts";
import { rgbToHex } from "@/domain/color.ts";
import { RasterCanvas } from "./RasterCanvas.tsx";
import { Badge } from "./primitives.tsx";
import type { RasterImage } from "@/domain/models.ts";

function Arrow({ active }: { active: boolean }) {
  return (
    <div className="flex shrink-0 items-center px-1" aria-hidden>
      <svg width="34" height="16" viewBox="0 0 34 16" className={active ? "text-primary" : "text-border"}>
        <line x1="0" y1="8" x2="26" y2="8" stroke="currentColor" strokeWidth="2" />
        <path d="M26 3 L33 8 L26 13 Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function Block({ title, state, children, wide }: { title: string; state: "idle" | "active" | "done"; children: ReactNode; wide?: boolean }) {
  const ring =
    state === "active" ? "border-primary shadow-[0_0_0_1px_hsl(var(--primary))]" : state === "done" ? "border-primary/40" : "border-border";
  return (
    <div className={`flex ${wide ? "flex-[1.6]" : "flex-1"} min-w-0 flex-col rounded-lg border ${ring} bg-card`}>
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold tracking-tight">{title}</span>
        {state === "active" && <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />}
        {state === "done" && <span className="text-[10px] text-primary">✓</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-3">{children}</div>
    </div>
  );
}

function Thumb({ image, label }: { image: RasterImage; label?: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <RasterCanvas image={image} className="max-h-16 max-w-full rounded border border-border object-contain" />
      {label && <span className="font-mono text-[10px] text-muted-foreground">{label}</span>}
    </div>
  );
}

export function PipelineFlow() {
  const { inputImage, run, settings } = useStore();
  const targetCount = (settings.overrides.colorTargets ?? settings.colorTargets).length;

  const s = {
    input: inputImage ? "done" : "idle",
    classify: run.classification ? "done" : run.running && !run.classification ? "active" : "idle",
    branch: run.branch ? "done" : "idle",
    recolor: run.result ? "done" : run.variants.length > 0 ? "active" : "idle",
    solve: run.result ? "done" : run.variants.length === targetCount && run.running ? "active" : "idle",
  } as const;

  return (
    <div className="flex h-full w-full items-stretch">
      {/* INPUT */}
      <Block title="Input" state={s.input as never}>
        {inputImage ? (
          <>
            <RasterCanvas image={inputImage} className="max-h-24 max-w-full rounded border border-border object-contain" />
            <span className="font-mono text-[10px] text-muted-foreground">{inputImage.width}×{inputImage.height}</span>
          </>
        ) : (
          <span className="text-center text-[11px] text-muted-foreground">choose an image →</span>
        )}
      </Block>

      <Arrow active={s.classify !== "idle"} />

      {/* CLASSIFY */}
      <Block title="Classify" state={s.classify as never}>
        {run.classification ? (
          <div className="flex flex-col items-center gap-1 text-center">
            <Badge className="border-primary/40 text-primary">{run.classification.colorName}</Badge>
            <div className="font-mono text-[10px] text-muted-foreground">
              <div>design: {String(run.classification.isGraphicDesign)}</div>
              <div>solid bg: {String(run.classification.isBackgroundASolidColor)}</div>
              <div>translucid: {String(run.classification.hasTranslucidObject)}</div>
            </div>
          </div>
        ) : (
          <span className="text-[11px] text-muted-foreground">OpenAI</span>
        )}
      </Block>

      <Arrow active={s.branch !== "idle"} />

      {/* BRANCH */}
      <Block title="Branch" state={s.branch as never}>
        {run.branch ? (
          <div className="flex flex-col items-center gap-1 text-center">
            <div className="text-3xl font-bold text-primary">{run.branch}</div>
            <span className="text-[10px] text-muted-foreground">{run.branchReason}</span>
            {run.preWhiten && <Thumb image={run.preWhiten.image} label="pre-whitened" />}
          </div>
        ) : (
          <span className="text-[11px] text-muted-foreground">A or B</span>
        )}
      </Block>

      <Arrow active={s.recolor !== "idle"} />

      {/* RECOLOR + SOLVE — the visual centerpiece */}
      <Block title="Recolor → Matte" state={s.recolor as never} wide>
        <CenterStage />
      </Block>
    </div>
  );
}

/** Overlapped recolor variants (opacity = 1/count) resolving to the final matte
 * over a checker, with the variant grid beneath. */
function CenterStage() {
  const { run } = useStore();
  const variants = run.variants;
  const result = run.result;

  if (!result && variants.length === 0) {
    return <span className="text-[11px] text-muted-foreground">4 backgrounds → triangulation solve</span>;
  }

  const opacity = variants.length > 0 ? 1 / variants.length : 1;

  return (
    <div className="flex h-full w-full flex-col items-center justify-between gap-2">
      {/* stacked / final preview */}
      <div className="checker relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden rounded-lg border border-border">
        {result ? (
          <RasterCanvas image={result.rgba} className="max-h-full max-w-full object-contain" testId="result-canvas" />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center">
            {variants.map((v, i) => (
              <RasterCanvas
                key={i}
                image={v.image}
                className="absolute max-h-full max-w-full object-contain mix-blend-normal"
                style={{ opacity }}
              />
            ))}
          </div>
        )}
        {result && (
          <span className="absolute bottom-1 right-2 font-mono text-[10px] text-primary">final αPNG</span>
        )}
      </div>

      {/* variant grid */}
      <div className="grid w-full grid-cols-4 gap-1.5">
        {run.variants.map((v, i) => (
          <div key={i} className="flex flex-col items-center gap-0.5">
            <RasterCanvas image={v.image} className="h-10 w-full rounded border border-border object-cover" />
            <span className="h-1.5 w-full rounded" style={{ background: v.target.hex }} title={`${v.target.key} ${v.target.hex}`} />
          </div>
        ))}
        {Array.from({ length: Math.max(0, 4 - run.variants.length) }).map((_, i) => (
          <div key={`ph-${i}`} className="h-10 w-full rounded border border-dashed border-border/50" />
        ))}
      </div>

      {run.estimatedBackgrounds && result && (
        <div className="flex w-full items-center justify-center gap-2">
          {Object.entries(run.estimatedBackgrounds).map(([k, rgb]) => (
            <span key={k} className="h-3 w-3 rounded-full border border-border" title={`${k} ${rgbToHex(rgb[0], rgb[1], rgb[2])}`} style={{ background: rgbToHex(rgb[0], rgb[1], rgb[2]) }} />
          ))}
        </div>
      )}
    </div>
  );
}
