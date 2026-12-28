// The pipeline IS the manager + realtime results + event stream, merged. No
// modals. Design intent: only EXPERIMENT LEVERS are editable (force branch, pin
// classification flags). Everything else that the app uses internally (prompts,
// the 4 background colors, previews) is shown READ-ONLY so users understand the
// process without reading code. Every image output is downloadable.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "@/ui/store.ts";
import { rgbToHex } from "@/domain/color.ts";
import * as prompts from "@/domain/prompts.ts";
import type { ColorClassification } from "@/domain/models.ts";
import type { ForceBranch } from "@/domain/pipeline.ts";
import { effectiveBranch } from "@/domain/pipeline.ts";
import { effectiveClassification } from "@/application/settings.ts";
import { decodeFile } from "@/ui/useRunner.ts";
import { downloadJson, downloadRaster } from "@/ui/lib/raster.ts";
import { RasterCanvas } from "./RasterCanvas.tsx";
import { DownloadableImage } from "./DownloadableImage.tsx";
import { Button, FieldLabel, Info, Switch } from "./primitives.tsx";

function Arrow({ active }: { active: boolean }) {
  return (
    <div className="hidden shrink-0 items-center px-1 xl:flex" aria-hidden>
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
    <div className={`flex ${wide ? "flex-[1.9]" : "flex-1"} min-h-[300px] min-w-0 flex-col rounded-lg border ${ring} bg-card xl:min-h-0`}>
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
  const locked = useStore((s) => s.locked);
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-muted/30 p-2">
      <span className="flex items-center gap-1.5">
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        {info && <Info text={info} />}
        {editable !== undefined && (
          <span className={`ml-auto rounded px-1 text-[8px] uppercase tracking-wide ${editable && locked ? "bg-yellow-500/20 text-yellow-600 dark:text-yellow-400" : editable ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>
            {editable ? (locked ? "locked — reset to edit" : "editable") : "read-only"}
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
  const { inputImage, run, settings, locked } = useStore();
  const targetCount = (settings.overrides.colorTargets ?? settings.colorTargets).length;
  // Levers lock the moment a run starts and STAY locked through the settled
  // phase (done/failed/cancelled) until the user Resets. `busy` == locked.
  const busy = locked;

  // Branch (step 3) is only truly "done" once its own work finished: for Branch
  // B that means the pre-whiten image exists; for A the decision itself suffices.
  const branchDone = !!run.branch && (run.branch === "A" || !!run.preWhiten);
  const st = {
    input: inputImage ? "done" : "idle",
    classify: run.classification ? "done" : run.classifyStarted && !run.classification ? "active" : "idle",
    branch: branchDone ? "done" : busy && run.classification && !branchDone ? "active" : "idle",
    // step 4 becomes active ONLY after step 3 is fully concluded
    center: run.result ? "done" : run.variants.length > 0 ? "active" : busy && branchDone ? "active" : "idle",
  } as const;

  return (
    <div className="flex h-full w-full flex-col gap-3 xl:flex-row xl:items-stretch xl:gap-0">
      <Block title="Input" num={1} state={st.input as never} info="The image you want a transparent-background version of. Everything downstream operates on this.">
        <InputControls busy={busy} />
      </Block>

      <Arrow active={st.classify !== "idle"} />

      <Block title="Classify" num={2} state={st.classify as never} info="Natural-language color naming (Gemini 3.5 Flash-Lite or OpenAI gpt-5-nano) runs in parallel with a System-One decision model (Gemini Decision 2 or TypeSafe Jev) for the three boolean flags. You may override any field.">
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

  // The control IS the result: each field shows the model's value once it
  // arrives ("from model"), and the user may pin/override the same field.
  const colorValue = o.classification?.colorName ?? clf?.colorName ?? "";
  const colorPinned = o.classification?.colorName !== undefined;

  return (
    <>
      <Section label="classification" editable info="Filled in by the model when you run. You can override any field — pin all four to skip the classification step.">
        <label className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">color name</span>
          <Info text="The predominant color the model detects. Filled in from the model; type to override." />
          <span className={`ml-auto rounded px-1 text-[8px] uppercase ${colorPinned ? "bg-primary/20 text-primary" : clf ? "bg-muted text-muted-foreground" : ""}`}>
            {colorPinned ? "pinned" : clf ? "from model" : "pending"}
          </span>
          <input
            placeholder={clf ? clf.colorName : "auto"}
            disabled={busy}
            value={colorValue}
            onChange={(e) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, colorName: e.target.value || undefined } } }))}
            className="h-6 w-20 rounded border border-input bg-transparent px-2 text-xs disabled:opacity-40"
          />
        </label>
        {flags.map((f) => {
          const pinnedVal = (o.classification as Partial<ColorClassification> | undefined)?.[f.key];
          const isPinned = pinnedVal !== undefined;
          const modelVal = clf ? (clf[f.key] as boolean) : undefined;
          const effective = isPinned ? Boolean(pinnedVal) : (modelVal ?? false);
          const tag = isPinned ? "pinned" : modelVal !== undefined ? "from model" : "pending";
          return (
            <div key={f.key} className="flex items-center justify-between">
              <FieldLabel label={f.label} info={f.info} />
              <div className="flex items-center gap-1.5">
                <span className={`rounded px-1 text-[8px] uppercase ${isPinned ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>{tag}</span>
                <Switch
                  checked={effective}
                  disabled={busy}
                  onCheckedChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, [f.key]: v } } }))}
                  aria-label={`pin ${f.label}`}
                />
                {isPinned && !busy && (
                  <button className="text-[10px] text-muted-foreground hover:text-foreground" aria-label={`unpin ${f.label}`}
                    onClick={() => setSettings((s) => { const c = { ...s.overrides.classification }; delete c[f.key]; return { ...s, overrides: { ...s.overrides, classification: c } }; })}>reset</button>
                )}
              </div>
            </div>
          );
        })}
        {clf?.rawArguments != null && (
          <details className="w-full">
            <summary className="cursor-pointer text-[10px] text-muted-foreground">raw model output</summary>
            <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[9px] text-muted-foreground">{JSON.stringify(clf.rawArguments, null, 1)}</pre>
          </details>
        )}
      </Section>

      <Section label="models" editable info="Choose which provider handles natural-language color naming and which System-One decision model evaluates the three boolean flags.">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[10px] text-muted-foreground">color</span>
          <div className="flex gap-1">
            <Button
              size="sm"
              disabled={busy}
              variant={settings.providers.colorNamer === "gemini" ? "default" : "outline"}
              onClick={() => setSettings((s) => ({ ...s, providers: { ...s.providers, colorNamer: "gemini" } }))}
            >
              Gemini
            </Button>
            <Button
              size="sm"
              disabled={busy}
              variant={settings.providers.colorNamer === "openai" ? "default" : "outline"}
              onClick={() => setSettings((s) => ({ ...s, providers: { ...s.providers, colorNamer: "openai" } }))}
            >
              OpenAI
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[10px] text-muted-foreground">flags</span>
          <div className="flex gap-1">
            <Button
              size="sm"
              disabled={busy}
              variant={settings.providers.flagDecider === "gemini-decision" ? "default" : "outline"}
              onClick={() => setSettings((s) => ({ ...s, providers: { ...s.providers, flagDecider: "gemini-decision" } }))}
            >
              Gemini Decision 2
            </Button>
            <Button
              size="sm"
              disabled={busy}
              variant={settings.providers.flagDecider === "typesafe-jev" ? "default" : "outline"}
              onClick={() => setSettings((s) => ({ ...s, providers: { ...s.providers, flagDecider: "typesafe-jev" } }))}
            >
              TypeSafe Jev
            </Button>
          </div>
        </div>
      </Section>

      <Section label="prompt & decision questions" info="The exact natural-language prompt for predominant color and the three atomic noul questions sent to the System-One decision model.">
        <ReadOnlyText>
          <span className="text-primary">color:</span> {prompts.PREDOMINANT_COLOR_PROMPT}
        </ReadOnlyText>
        {Object.entries(prompts.FLAG_DECISION_QUESTIONS).map(([key, q]) => (
          <ReadOnlyText key={key}>
            <span className="text-primary">{key}:</span> {q.instructions}
            <div className="mt-0.5 text-[9px] opacity-80">
              true: {q.trueDescription} · false: {q.falseDescription}
            </div>
          </ReadOnlyText>
        ))}
      </Section>
    </>
  );
}

// ---- 3 · Branch -------------------------------------------------------------

function BranchBlock({ busy }: { busy: boolean }) {
  const { settings, run } = useStore();
  const setSettings = useStore((s) => s.setSettings);
  const o = settings.overrides;
  // Effective (live) branch: forced choice wins immediately, else predicted from
  // the known classification (pins or model), else the resolved run branch.
  // `decided` is null until forced / predicted from classification / run-resolved;
  // `eff` biases to B for DISPLAY (matches decideBranch) so the pre-whiten stage
  // stays visible while undecided. The ✓ only shows on a genuinely decided branch.
  const decided = effectiveBranch(o.forceBranch, effectiveClassification(o, run.classification)) ?? run.branch;
  const eff = decided ?? "B";
  const isB = eff === "B";
  // The pre-whiten prompt actually used (Branch B): translucidness resolved from
  // the effective classification, updating live.
  const effClf = effectiveClassification(o, run.classification);
  const resolvedPreWhiten =
    effClf.hasTranslucidObject !== undefined && effClf.isGraphicDesign !== undefined
      ? prompts.buildPreWhitenPrompt(effClf.hasTranslucidObject, effClf.isGraphicDesign)
      : prompts.PRE_WHITEN_PROMPT + prompts.TRANSLUCIDNESS_PROMPT;

  return (
    <>
      <Section label="branch" editable info="Auto lets the classifier choose the route; force A or B to override. The views below update to match your choice.">
        <div className="flex items-center gap-1.5">
          {(["auto", "A", "B"] as ForceBranch[]).map((b) => (
            <Button key={b} size="sm" disabled={busy} variant={(o.forceBranch ?? "auto") === b ? "default" : "outline"} onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, forceBranch: b } }))}>
              {b}{b !== "auto" && decided === b ? " ✓" : ""}
            </Button>
          ))}
          {decided && <span className="ml-1 text-[10px] text-muted-foreground">effective → <span className="text-primary">{decided}</span></span>}
        </div>
        {run.branchReason && <span className="text-[10px] text-muted-foreground">{run.branchReason}</span>}
        {!run.branchReason && eff && <span className="text-[10px] text-muted-foreground">{isB ? "pre-whiten, then recolor over 4 backgrounds" : "skip pre-whiten, recolor over 4 backgrounds"}</span>}
      </Section>

      {/* pre-whiten stage — only exists on Branch B; shown live for the effective branch */}
      {isB ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-md bg-muted/30 p-2">
            <span className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">pre-whitened (product)</span>
              <Info text="Branch B removes the background first. This transparent PNG is the input to the recolor stage." />
            </span>
            <div className="checker flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden rounded border border-border">
              {run.preWhiten ? (
                <DownloadableImage image={run.preWhiten.image} filename="pre-whitened.png" className="h-full w-full" />
              ) : (
                <span className="p-3 text-center text-[10px] text-muted-foreground">{run.running ? "generating…" : "produced when you Run"}</span>
              )}
            </div>
          </div>
          <Section label="pre-whiten prompt" info="The exact prompt used to remove the background.">
            <ReadOnlyText>{resolvedPreWhiten}</ReadOnlyText>
          </Section>
        </>
      ) : (
        <Section label="pre-whiten" info="Only Branch B pre-whitens. Branch A recolors the input directly, so this stage is skipped.">
          <span className="text-[11px] text-muted-foreground">Skipped on Branch A — the input is recolored directly.</span>
        </Section>
      )}
    </>
  );
}

// ---- 4 · Recolor → Matte (centerpiece) --------------------------------------

function CenterBlock({ targetCount }: { targetCount: number }) {
  const { settings, run } = useStore();
  const targets = settings.overrides.colorTargets ?? settings.colorTargets;
  const variants = run.variants;
  const result = run.result;
  // Branch-conditional, LIVE: the effective branch (forced pin or predicted from
  // classification) selects which recolor template + variable is shown, updating
  // in realtime as the user forces A/B — not waiting for a run.
  const o = settings.overrides;
  const effClf = effectiveClassification(o, run.classification);
  const eff = effectiveBranch(o.forceBranch, effClf) ?? run.branch ?? "B";
  const isDesign = eff === "B";
  const predom = eff === "B" ? "branco" : effClf.colorName ?? "{predominant_color}";
  const promptFor = (hex: string) =>
    isDesign
      ? prompts.DESIGN_PROMPT_TEMPLATE.replace("{current_color}", hex).trim()
      : prompts.PROMPT_TEMPLATE.replace("{predominant_color}", predom).replace("{current_color}", hex);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* options at the TOP */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md bg-muted/30 p-2">
        <span className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">backgrounds</span>
          <Info text="The 4 fixed colors the subject is placed over. The technique needs four clearly different backgrounds to recover transparency." />
        </span>
        {targets.map((t) => (
          <span key={t.key} className="flex items-center gap-1" title={`${t.key} ${t.hex}`}>
            <span className="h-3.5 w-3.5 rounded border border-border" style={{ background: t.hex }} />
            <span className="font-mono text-[10px] text-muted-foreground">{t.hex}</span>
          </span>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">recolor prompt</span>
          <Info text="The exact recolor prompt for this branch, with values filled in. One prompt is sent per background." />
        </span>
        <div className="flex w-full flex-col gap-1">
          {targets.map((t) => (
            <ReadOnlyText key={t.key}>
              <span className="text-primary">{t.key}:</span> {promptFor(t.hex)}
            </ReadOnlyText>
          ))}
        </div>
        {/* the other branch's template stays VISIBLE (collapsed) so no prompt disappears */}
        <details className="w-full">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">other branch template ({isDesign ? "non-design/A" : "design/B"}, not used this branch)</summary>
          <ReadOnlyText>{isDesign ? prompts.PROMPT_TEMPLATE : prompts.DESIGN_PROMPT_TEMPLATE}</ReadOnlyText>
        </details>
      </div>

      {/* live preview — during generation the variants SPLIT+MERGE into one frame
          (each occupies a horizontal band of a single image); the final PNG is
          the centerpiece once solved. */}
      <div className="checker relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden rounded-lg border border-border">
        {result ? (
          <DownloadableImage image={result.rgba} filename="final-matte.png" className="h-full w-full" canvasClassName="max-h-full max-w-full object-contain" testId="result-canvas" />
        ) : variants.length > 0 ? (
          <MergedSlices variants={variants} />
        ) : (
          <div className="flex items-center justify-center">
            <span className="p-4 text-center text-[11px] text-muted-foreground">4 backgrounds → least-squares matte → final transparent PNG</span>
          </div>
        )}

        {result ? (
          <span className="absolute bottom-1 right-2 rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] text-primary">final αPNG</span>
        ) : variants.length > 0 ? (
          <span className="absolute left-2 top-1 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-primary">
            {variants.length === targetCount && run.running ? "solving…" : `${variants.length}/${targetCount} backgrounds`}
          </span>
        ) : null}
      </div>

      {/* bigger recolor thumbnails with explicit download buttons */}
      <div className="grid shrink-0 grid-cols-4 gap-2" style={{ height: 104 }}>
        {targets.map((t, i) => {
          const v = variants[i];
          return (
            <div key={i} className="flex min-h-0 flex-col gap-1">
              <div className="checker flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded border border-border">
                {v ? (
                  <DownloadableImage image={v.image} filename={`recolor-${t.key}.png`} className="h-full w-full" />
                ) : (
                  <span className="text-[9px] text-muted-foreground">{t.key}</span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <span className="h-2 w-2 shrink-0 rounded" style={{ background: t.hex }} />
                <span className="font-mono text-[9px] text-muted-foreground">{t.key}</span>
                {v && (
                  <Button size="sm" variant="outline" className="ml-auto h-5 px-1.5 text-[9px]" onClick={() => downloadRaster(v.image, `recolor-${t.key}.png`)}>↓</Button>
                )}
              </div>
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
            <Button size="sm" variant="outline" className="ml-auto h-6"
              onClick={() => downloadJson({ classification: run.classification, branch: run.branch, estimatedBackgrounds: run.estimatedBackgrounds, usage: run.usage, events: run.events }, "run-manifest.json")}
            >↓ run manifest (json)</Button>
          )}
        </div>
      )}
    </div>
  );
}

/** During generation the frame is split into N horizontal bands — band i shows
 * the i-th horizontal slice of the i-th recolor variant, so the bands assemble
 * into ONE continuous image made of differently-backgrounded stripes.
 *
 * The split is of the IMAGE (its object-contain'd rectangle), not the raw
 * container: we measure the container, compute where the image actually sits
 * (letterboxed to preserve aspect), divide THAT rectangle into N equal bands,
 * and fill each band's leftover letterbox with the variant's own solid
 * background hex — so the stripes read as one seamless image that fills the
 * frame edge-to-edge. */
function MergedSlices({
  variants,
}: {
  variants: Array<{ image: import("@/domain/models.ts").RasterImage; target: import("@/domain/models.ts").ColorTarget }>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const n = variants.length;
  const iw = variants[0]?.image.width ?? 1;
  const ih = variants[0]?.image.height ?? 1;

  // contained image rectangle (object-contain) inside the measured container
  const a = iw / ih;
  const cA = box.w / (box.h || 1);
  const dispH = cA > a ? box.h : box.w / a;
  const dispW = cA > a ? box.h * a : box.w;
  const offX = (box.w - dispW) / 2;
  const offY = (box.h - dispH) / 2;
  const bandH = dispH / (n || 1);

  return (
    <div ref={ref} className="absolute inset-0">
      {box.w > 0 && variants.map((v, i) => {
        // vertical extent of band i; the first/last bands extend into the top/
        // bottom letterbox so the solid colour reaches the frame edges.
        const top = i === 0 ? 0 : offY + i * bandH;
        const bottom = i === n - 1 ? box.h : offY + (i + 1) * bandH;
        return (
          <div
            key={i}
            className="absolute left-0 w-full overflow-hidden"
            style={{ top, height: Math.max(0, bottom - top), background: v.target.hex }}
          >
            {/* the FULL image, placed at the contained rect; because the band is
                clipped, only this variant's own horizontal slice is visible, and
                the band's hex background fills any left/right letterbox. */}
            <RasterCanvas
              image={v.image}
              className="absolute"
              style={{ left: offX, top: offY - top, width: dispW, height: dispH }}
            />
          </div>
        );
      })}
    </div>
  );
}
