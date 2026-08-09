// The pipeline IS the manager + realtime results + event stream, merged. No
// modals. Design intent: only EXPERIMENT LEVERS are editable (force branch, pin
// classification flags). Everything else that the app uses internally (prompts,
// the 4 background colors, previews) is shown READ-ONLY so users understand the
// process without reading code. Every image output is downloadable.

import { useRef, useState, type ReactNode } from "react";
import { useStore } from "@/ui/store.ts";
import { rgbToHex } from "@/domain/color.ts";
import * as prompts from "@/domain/prompts.ts";
import type { ColorClassification } from "@/domain/models.ts";
import type { ForceBranch } from "@/domain/pipeline.ts";
import { decodeFile } from "@/ui/useRunner.ts";
import { downloadJson } from "@/ui/lib/raster.ts";
import { RasterCanvas } from "./RasterCanvas.tsx";
import { DownloadableImage } from "./DownloadableImage.tsx";
import { Badge, Button, FieldLabel, Info, Switch } from "./primitives.tsx";

function Arrow({ active }: { active: boolean }) {
  return (
    <div className="flex shrink-0 items-center px-1" aria-hidden>
      <svg width="28" height="16" viewBox="0 0 28 16" className={active ? "text-primary" : "text-border"}>
        <line x1="0" y1="8" x2="20" y2="8" stroke="currentColor" strokeWidth="2" />
        <path d="M20 3 L27 8 L20 13 Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function Block({ title, num, info, state, children, wide }: { title: string; num: number; info: string; state: "idle" | "active" | "done"; children: ReactNode; wide?: boolean }) {
  const ring = state === "active" ? "border-primary" : state === "done" ? "border-primary/40" : "border-border";
  return (
    <div className={`flex ${wide ? "flex-[1.9]" : "flex-1"} min-w-0 flex-col rounded-lg border ${ring} bg-card`}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[9px] text-muted-foreground">{num}</span>
        <span className="text-xs font-semibold tracking-tight">{title}</span>
        <Info text={info} />
        {state === "active" && <span className="ml-auto h-2 w-2 animate-pulse rounded-full bg-primary" />}
        {state === "done" && <span className="ml-auto text-[10px] text-primary">✓</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2.5">{children}</div>
    </div>
  );
}

function Section({ label, info, children, editable }: { label: string; info?: string; children: ReactNode; editable?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-muted/30 p-2">
      <span className="flex items-center gap-1.5">
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        {info && <Info text={info} />}
        {editable !== undefined && (
          <span className={`ml-auto rounded px-1 text-[8px] uppercase tracking-wide ${editable ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>
            {editable ? "editable" : "read-only"}
          </span>
        )}
      </span>
      {children}
    </div>
  );
}

function ReadOnlyText({ children }: { children: ReactNode }) {
  return <div className="rounded border border-border/60 bg-background/40 px-2 py-1 font-mono text-[10px] leading-snug text-muted-foreground">{children}</div>;
}

// ---------------------------------------------------------------------------

export function PipelineFlow() {
  const { inputImage, run, settings } = useStore();
  const targetCount = (settings.overrides.colorTargets ?? settings.colorTargets).length;
  const busy = run.running;

  const st = {
    input: inputImage ? "done" : "idle",
    classify: run.classification ? "done" : busy && !run.classification ? "active" : "idle",
    branch: run.branch ? "done" : busy && run.classification && !run.branch ? "active" : "idle",
    center: run.result ? "done" : run.variants.length > 0 || (busy && run.branch) ? "active" : "idle",
  } as const;

  return (
    <div className="flex h-full w-full items-stretch">
      <Block title="Input" num={1} state={st.input as never} info="The image you want a transparent-background version of. Everything downstream operates on this.">
        <InputControls busy={busy} />
      </Block>

      <Arrow active={st.classify !== "idle"} />

      <Block title="Classify" num={2} state={st.classify as never} info="OpenAI inspects the image and returns its predominant color and three flags. You may override any flag to steer the pipeline.">
        <ClassifyBlock busy={busy} />
      </Block>

      <Arrow active={st.branch !== "idle"} />

      <Block title="Branch" num={3} state={st.branch as never} info="Two routes. A: a graphic design on a non-solid background is recolored directly. B: everything else is pre-whitened (background removed) then recolored over 4 colors.">
        <BranchBlock busy={busy} />
      </Block>

      <Arrow active={st.center !== "idle"} />

      <Block title="Recolor → Matte" num={4} state={st.center as never} wide info="The subject is composited over 4 known background colors; a least-squares solve over those 4 recovers the true per-pixel transparency (the final PNG).">
        <CenterBlock targetCount={targetCount} />
      </Block>
    </div>
  );
}

// ---- 1 · Input --------------------------------------------------------------

function InputControls({ busy }: { busy: boolean }) {
  const { inputImage, setInputImage } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState("");
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        aria-label="image file input"
        disabled={busy}
        className="sr-only absolute h-px w-px overflow-hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setErr("");
          try { setInputImage(await decodeFile(f)); } catch (ex) { setErr((ex as Error).message); }
        }}
      />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
        {inputImage ? "Replace image" : "Choose image"}
      </Button>
      {err && <span className="text-[10px] text-destructive">decode: {err}</span>}
      <div className="checker flex flex-1 items-center justify-center overflow-hidden rounded-md border border-border">
        {inputImage ? (
          <DownloadableImage image={inputImage} filename="input.png" className="h-full w-full" />
        ) : (
          <span className="p-4 text-center text-[11px] text-muted-foreground">drop or choose an image</span>
        )}
      </div>
      {inputImage && <span className="text-center font-mono text-[10px] text-muted-foreground">{inputImage.width}×{inputImage.height}</span>}
    </>
  );
}

// ---- 2 · Classify -----------------------------------------------------------

function ClassifyBlock({ busy }: { busy: boolean }) {
  const { settings, setSettings, run } = useStore();
  const o = settings.overrides;
  const clf = run.classification;
  const flags = [
    { label: "graphic design", key: "isGraphicDesign" as const, info: "Is the image a graphic design (poster/illustration) rather than a photo?" },
    { label: "solid background", key: "isBackgroundASolidColor" as const, info: "Is the current background already a single flat color?" },
    { label: "translucid object", key: "hasTranslucidObject" as const, info: "Does the subject contain glass/smoke/semi-transparent parts that need soft alpha?" },
  ];

  return (
    <>
      <Section label="override the model" editable info="These are the only classifier values you can change. Pin one to force it; pin all four to skip the OpenAI call entirely.">
        <label className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">color name</span>
          <Info text="The predominant color name the model would return. Override to force it." />
          <input
            placeholder="auto"
            disabled={busy}
            value={o.classification?.colorName ?? ""}
            onChange={(e) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, colorName: e.target.value || undefined } } }))}
            className="ml-auto h-6 w-20 rounded border border-input bg-transparent px-2 text-xs disabled:opacity-40"
          />
        </label>
        {flags.map((f) => {
          const pinned = (o.classification as Partial<ColorClassification> | undefined)?.[f.key];
          const isPinned = pinned !== undefined;
          return (
            <div key={f.key} className="flex items-center justify-between">
              <FieldLabel label={f.label} info={f.info} />
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted-foreground">{isPinned ? String(pinned) : "auto"}</span>
                <Switch
                  checked={isPinned ? Boolean(pinned) : false}
                  disabled={busy}
                  onCheckedChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, [f.key]: v } } }))}
                  aria-label={`pin ${f.label}`}
                />
                {isPinned && !busy && (
                  <button className="text-[10px] text-muted-foreground hover:text-foreground" aria-label={`unpin ${f.label}`}
                    onClick={() => setSettings((s) => { const c = { ...s.overrides.classification }; delete c[f.key]; return { ...s, overrides: { ...s.overrides, classification: c } }; })}>unpin</button>
                )}
              </div>
            </div>
          );
        })}
      </Section>

      <Section label="model result">
        {clf ? (
          <div className="flex flex-col items-center gap-1">
            <Badge className="border-primary/40 text-primary">{clf.colorName}</Badge>
            <div className="font-mono text-[10px] text-muted-foreground">
              design {String(clf.isGraphicDesign)} · solid {String(clf.isBackgroundASolidColor)} · translucid {String(clf.hasTranslucidObject)}
            </div>
            {clf.rawArguments != null && (
              <details className="w-full">
                <summary className="cursor-pointer text-[10px] text-muted-foreground">raw model output</summary>
                <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[9px] text-muted-foreground">{JSON.stringify(clf.rawArguments, null, 1)}</pre>
              </details>
            )}
          </div>
        ) : (
          <span className="text-center text-[11px] text-muted-foreground">runs on OpenAI when you press Run</span>
        )}
      </Section>

      <Section label="developer prompt sent" info="The exact instruction sent to the classifier model. Read-only — this is what the app uses.">
        <ReadOnlyText>{prompts.DEVELOPER_PROMPT}</ReadOnlyText>
      </Section>
    </>
  );
}

// ---- 3 · Branch -------------------------------------------------------------

function BranchBlock({ busy }: { busy: boolean }) {
  const { settings, setSettings, run } = useStore();
  const o = settings.overrides;
  return (
    <>
      <Section label="force branch" editable info="Let the classifier decide (auto), or force route A or B to experiment.">
        <div className="flex gap-1.5">
          {(["auto", "A", "B"] as ForceBranch[]).map((b) => (
            <Button key={b} size="sm" disabled={busy} variant={(o.forceBranch ?? "auto") === b ? "default" : "outline"} onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, forceBranch: b } }))}>
              {b}
            </Button>
          ))}
        </div>
      </Section>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 rounded-md bg-muted/30 p-2">
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">result</span>
        {run.branch ? (
          <div className="flex min-h-0 flex-1 flex-col items-center gap-2 text-center">
            <div className="text-5xl font-bold text-primary">{run.branch}</div>
            <span className="text-[10px] text-muted-foreground">{run.branchReason}</span>
            {run.preWhiten ? (
              <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1">
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">pre-whitened</span>
                <div className="checker flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden rounded border border-border">
                  <DownloadableImage image={run.preWhiten.image} filename="pre-whitened.png" className="h-full w-full" />
                </div>
              </div>
            ) : (
              <span className="text-[10px] text-muted-foreground">Branch A recolors the input directly (no pre-whiten).</span>
            )}
          </div>
        ) : (
          <span className="text-center text-[11px] text-muted-foreground">Both branches recolor over 4 backgrounds + triangulate. Difference: B pre-whitens first; A skips it.</span>
        )}
      </div>

      <Section label="pre-whiten prompt (Branch B only)" info="Sent to Gemini to remove the background before recoloring. Only used on Branch B. Read-only.">
        <ReadOnlyText>{prompts.PRE_WHITEN_PROMPT}</ReadOnlyText>
      </Section>

      <Section label="translucidness addendum" info="Appended to the pre-whiten prompt UNLESS the subject is an opaque graphic design (i.e. added when there may be see-through parts), to preserve soft transparency.">
        <ReadOnlyText>{prompts.TRANSLUCIDNESS_PROMPT}</ReadOnlyText>
      </Section>
    </>
  );
}

// ---- 4 · Recolor → Matte (centerpiece) --------------------------------------

function CenterBlock({ targetCount }: { targetCount: number }) {
  const { settings, run } = useStore();
  const targets = settings.overrides.colorTargets ?? settings.colorTargets;
  const variants = run.variants;
  const result = run.result;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* options at the TOP */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md bg-muted/30 p-2">
        <span className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">backgrounds</span>
          <Info text="The 4 fixed colors the subject is composited over. The math needs 4 chromatically-distinct backgrounds — these are not user-tunable." />
          <span className="rounded bg-muted px-1 text-[8px] uppercase tracking-wide text-muted-foreground">read-only</span>
        </span>
        {targets.map((t) => (
          <span key={t.key} className="flex items-center gap-1" title={`${t.key} ${t.hex}`}>
            <span className="h-3.5 w-3.5 rounded border border-border" style={{ background: t.hex }} />
            <span className="font-mono text-[10px] text-muted-foreground">{t.hex}</span>
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">recolor prompts</span>
          <Info text="Sent to Gemini per background. Which template is used depends on the branch: design (Branch B) vs non-design (Branch A). Both are read-only." />
          <span className="rounded bg-muted px-1 text-[8px] uppercase tracking-wide text-muted-foreground">read-only</span>
        </span>
        <div className="flex w-full flex-col gap-1">
          <ReadOnlyText>
            <span className="text-primary">design (B):</span> {prompts.DESIGN_PROMPT_TEMPLATE.trim()}
          </ReadOnlyText>
          <ReadOnlyText>
            <span className="text-primary">non-design (A):</span> {prompts.PROMPT_TEMPLATE}
          </ReadOnlyText>
        </div>
      </div>

      {/* the live preview — the final PNG is the centerpiece */}
      <div className="checker relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden rounded-lg border border-border">
        {result ? (
          <DownloadableImage image={result.rgba} filename="final-matte.png" className="h-full w-full" testId="result-canvas" />
        ) : variants.length > 0 ? (
          // While generating: split the frame horizontally into N columns, one
          // recolor variant per column (no opacity blending).
          <div className="flex h-full w-full">
            {variants.map((v, i) => (
              <div key={i} className="flex min-w-0 flex-1 items-center justify-center border-r border-border/30 last:border-r-0">
                <RasterCanvas image={v.image} className="max-h-full max-w-full object-contain" />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-center">
            <span className="p-4 text-center text-[11px] text-muted-foreground">4 backgrounds → least-squares matte → final transparent PNG</span>
          </div>
        )}

        {result ? (
          <span className="absolute bottom-1 right-2 rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] text-primary">final αPNG · hover to download</span>
        ) : variants.length > 0 ? (
          <span className="absolute left-2 top-1 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-primary">
            {variants.length === targetCount && run.running ? "solving…" : `${variants.length}/${targetCount} backgrounds`}
          </span>
        ) : null}
      </div>

      {/* bigger recolor thumbnails + downloads */}
      <div className="grid shrink-0 grid-cols-4 gap-2" style={{ height: 88 }}>
        {targets.map((t, i) => {
          const v = variants[i];
          return (
            <div key={i} className="flex min-h-0 flex-col gap-0.5">
              <div className="checker flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded border border-border">
                {v ? (
                  <DownloadableImage image={v.image} filename={`recolor-${t.key}.png`} className="h-full w-full" />
                ) : (
                  <span className="text-[9px] text-muted-foreground">{t.key}</span>
                )}
              </div>
              <span className="flex items-center justify-center gap-1">
                <span className="h-1.5 flex-1 rounded" style={{ background: t.hex }} />
                <span className="font-mono text-[8px] text-muted-foreground">{t.key}</span>
              </span>
            </div>
          );
        })}
      </div>

      {(run.estimatedBackgrounds || result) && (
        <div className="flex shrink-0 items-center gap-2">
          {run.estimatedBackgrounds && (
            <>
              <span className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-muted-foreground">
                est. bg <Info text="The background color the solver recovered for each variant — how close Gemini got to the requested hex." />
              </span>
              {Object.entries(run.estimatedBackgrounds).map(([k, rgb]) => (
                <span key={k} className="h-3 w-3 rounded-full border border-border" style={{ background: rgbToHex(rgb[0], rgb[1], rgb[2]) }} title={`${k} ${rgbToHex(rgb[0], rgb[1], rgb[2])}`} />
              ))}
            </>
          )}
          {result && (
            <button
              className="ml-auto rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
              onClick={() => downloadJson({ classification: run.classification, branch: run.branch, estimatedBackgrounds: run.estimatedBackgrounds, events: run.events }, "run-manifest.json")}
            >↓ run manifest (json)</button>
          )}
        </div>
      )}
    </div>
  );
}
