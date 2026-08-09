// The pipeline IS the manager + the realtime results + the event stream — all
// merged into one horizontal surface. No modals. Config controls live inside
// each block next to that block's live output, and are disabled while running.

import { useRef, useState, type ReactNode } from "react";
import { useStore } from "@/ui/store.ts";
import { rgbToHex } from "@/domain/color.ts";
import * as prompts from "@/domain/prompts.ts";
import { DEFAULT_COLOR_TARGETS } from "@/application/settings.ts";
import type { ColorClassification } from "@/domain/models.ts";
import type { ForceBranch } from "@/domain/pipeline.ts";
import { decodeFile } from "@/ui/useRunner.ts";
import { RasterCanvas } from "./RasterCanvas.tsx";
import { Badge, Button, Switch, Textarea } from "./primitives.tsx";

function Arrow({ active }: { active: boolean }) {
  return (
    <div className="flex shrink-0 items-center px-1" aria-hidden>
      <svg width="30" height="16" viewBox="0 0 30 16" className={active ? "text-primary" : "text-border"}>
        <line x1="0" y1="8" x2="22" y2="8" stroke="currentColor" strokeWidth="2" />
        <path d="M22 3 L29 8 L22 13 Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function Block({ title, num, state, children, wide }: { title: string; num: number; state: "idle" | "active" | "done"; children: ReactNode; wide?: boolean }) {
  const ring = state === "active" ? "border-primary" : state === "done" ? "border-primary/40" : "border-border";
  return (
    <div className={`flex ${wide ? "flex-[1.8]" : "flex-1"} min-w-0 flex-col rounded-lg border ${ring} bg-card`}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[9px] text-muted-foreground">{num}</span>
        <span className="text-xs font-semibold tracking-tight">{title}</span>
        {state === "active" && <span className="ml-auto h-2 w-2 animate-pulse rounded-full bg-primary" />}
        {state === "done" && <span className="ml-auto text-[10px] text-primary">✓</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2.5">{children}</div>
    </div>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-muted/30 p-2">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </div>
  );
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
      <Block title="Input" num={1} state={st.input as never}>
        <InputControls busy={busy} />
      </Block>

      <Arrow active={st.classify !== "idle"} />

      <Block title="Classify" num={2} state={st.classify as never}>
        <ClassifyBlock busy={busy} />
      </Block>

      <Arrow active={st.branch !== "idle"} />

      <Block title="Branch" num={3} state={st.branch as never}>
        <BranchBlock busy={busy} />
      </Block>

      <Arrow active={st.center !== "idle"} />

      <Block title="Recolor → Matte" num={4} state={st.center as never} wide>
        <CenterBlock targetCount={targetCount} busy={busy} />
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
      <div className="checker flex flex-1 items-center justify-center rounded-md border border-border">
        {inputImage ? (
          <RasterCanvas image={inputImage} className="max-h-full max-w-full object-contain" />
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
    { label: "graphic design", key: "isGraphicDesign" as const },
    { label: "solid background", key: "isBackgroundASolidColor" as const },
    { label: "translucid object", key: "hasTranslucidObject" as const },
  ];

  return (
    <>
      <Section label="override (pin to skip the model)">
        <input
          placeholder="color_name — auto"
          disabled={busy}
          value={o.classification?.colorName ?? ""}
          onChange={(e) =>
            setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, colorName: e.target.value || undefined } } }))
          }
          className="h-7 w-full rounded border border-input bg-transparent px-2 text-xs disabled:opacity-40"
        />
        {flags.map((f) => {
          const pinned = (o.classification as Partial<ColorClassification> | undefined)?.[f.key];
          const isPinned = pinned !== undefined;
          return (
            <div key={f.key} className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">{f.label}</span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted-foreground">{isPinned ? String(pinned) : "auto"}</span>
                <Switch
                  checked={isPinned ? Boolean(pinned) : false}
                  disabled={busy}
                  onCheckedChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, classification: { ...s.overrides.classification, [f.key]: v } } }))}
                  aria-label={`pin ${f.label}`}
                />
                {isPinned && !busy && (
                  <button
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                    onClick={() => setSettings((s) => { const c = { ...s.overrides.classification }; delete c[f.key]; return { ...s, overrides: { ...s.overrides, classification: c } }; })}
                    aria-label={`unpin ${f.label}`}
                  >unpin</button>
                )}
              </div>
            </div>
          );
        })}
      </Section>

      <Section label="result">
        {clf ? (
          <div className="flex flex-col items-center gap-1">
            <Badge className="border-primary/40 text-primary">{clf.colorName}</Badge>
            <div className="font-mono text-[10px] text-muted-foreground">
              design {String(clf.isGraphicDesign)} · solid {String(clf.isBackgroundASolidColor)} · translucid {String(clf.hasTranslucidObject)}
            </div>
            {clf.rawArguments != null && (
              <details className="w-full">
                <summary className="cursor-pointer text-[10px] text-muted-foreground">raw tool args</summary>
                <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[9px] text-muted-foreground">{JSON.stringify(clf.rawArguments, null, 1)}</pre>
              </details>
            )}
          </div>
        ) : (
          <span className="text-center text-[11px] text-muted-foreground">OpenAI classifier</span>
        )}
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
      <Section label="force branch">
        <div className="flex gap-1.5">
          {(["auto", "A", "B"] as ForceBranch[]).map((b) => (
            <Button key={b} size="sm" disabled={busy} variant={(o.forceBranch ?? "auto") === b ? "default" : "outline"} onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, forceBranch: b } }))}>
              {b}
            </Button>
          ))}
        </div>
        <PromptEdit label="pre-whiten prompt" def={prompts.PRE_WHITEN_PROMPT} value={o.prompts?.preWhiten} disabled={busy}
          onChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, prompts: { ...s.overrides.prompts, preWhiten: v } } }))} />
      </Section>

      <Section label="result">
        {run.branch ? (
          <div className="flex flex-col items-center gap-1 text-center">
            <div className="text-4xl font-bold text-primary">{run.branch}</div>
            <span className="text-[10px] text-muted-foreground">{run.branchReason}</span>
            {run.preWhiten && (
              <div className="checker mt-1 rounded border border-border">
                <RasterCanvas image={run.preWhiten.image} className="max-h-16 object-contain" />
              </div>
            )}
          </div>
        ) : (
          <span className="text-center text-[11px] text-muted-foreground">A = recolor directly · B = pre-whiten + triangulate</span>
        )}
      </Section>
    </>
  );
}

// ---- 4 · Recolor → Matte (centerpiece) --------------------------------------

function CenterBlock({ targetCount, busy }: { targetCount: number; busy: boolean }) {
  const { settings, setSettings, run } = useStore();
  const targets = settings.overrides.colorTargets ?? settings.colorTargets;
  const variants = run.variants;
  const result = run.result;
  const opacity = variants.length > 0 ? 1 / variants.length : 1;
  const solving = busy && variants.length === targetCount && !result;

  return (
    <div className="flex h-full min-h-0 flex-row gap-2">
      {/* left: the live preview — the FINAL PNG is the centerpiece here */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className="checker relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border">
          {result ? (
            // FINAL transparent PNG over the checker
            <RasterCanvas image={result.rgba} className="absolute inset-0 h-full w-full object-contain" testId="result-canvas" />
          ) : variants.length > 0 ? (
            // overlapped recolor variants, each at 1/N opacity, all sharing the
            // same box (inset-0) so they align pixel-for-pixel.
            variants.map((v, i) => (
              <RasterCanvas key={i} image={v.image} className="absolute inset-0 h-full w-full object-contain" style={{ opacity }} />
            ))
          ) : (
            <span className="p-4 text-center text-[11px] text-muted-foreground">4 backgrounds → least-squares matte</span>
          )}

          {/* status labels */}
          {result ? (
            <span className="absolute bottom-1 right-2 rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[10px] text-primary">final αPNG</span>
          ) : variants.length > 0 ? (
            <span className="absolute left-2 top-1 rounded bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-primary">
              {solving ? "solving…" : `${variants.length}/${targetCount} variants · ${opacity.toFixed(2)} each`}
            </span>
          ) : null}
        </div>

        {/* variant grid — contained (not cropped) */}
        <div className="grid shrink-0 grid-cols-4 gap-1.5">
          {targets.map((t, i) => {
            const v = variants[i];
            return (
              <div key={i} className="flex flex-col items-center gap-0.5">
                <div className="checker flex h-12 w-full items-center justify-center overflow-hidden rounded border border-border">
                  {v ? (
                    <RasterCanvas image={v.image} className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="h-2 w-2 rounded-full border border-dashed border-border/60" />
                  )}
                </div>
                <span className="h-1.5 w-full rounded" style={{ background: t.hex }} title={`${t.key} ${t.hex}`} />
              </div>
            );
          })}
        </div>
        {run.estimatedBackgrounds && (
          <div className="flex shrink-0 items-center justify-center gap-2">
            <span className="text-[9px] uppercase tracking-wide text-muted-foreground">est. bg</span>
            {Object.entries(run.estimatedBackgrounds).map(([k, rgb]) => (
              <span key={k} className="h-3 w-3 rounded-full border border-border" style={{ background: rgbToHex(rgb[0], rgb[1], rgb[2]) }} title={`${k} ${rgbToHex(rgb[0], rgb[1], rgb[2])}`} />
            ))}
          </div>
        )}
      </div>

      {/* right: controls (disabled while running) */}
      <div className="flex w-40 shrink-0 flex-col gap-2 overflow-auto">
        <Section label="background targets">
          {targets.map((t, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input type="color" disabled={busy} value={t.hex.length === 7 ? t.hex : "#000000"}
                onChange={(e) => { const next = targets.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)); setSettings((s) => ({ ...s, overrides: { ...s.overrides, colorTargets: next } })); }}
                className="h-6 w-7 rounded border border-border bg-transparent disabled:opacity-40" aria-label={`${t.key} color`} />
              <span className="truncate font-mono text-[10px] text-muted-foreground" title={t.key}>{t.key}</span>
            </div>
          ))}
          {!busy && <button className="text-left text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, colorTargets: DEFAULT_COLOR_TARGETS } }))}>reset defaults</button>}
        </Section>
        <Section label="recolor prompt">
          <PromptEdit label="" def={prompts.DESIGN_PROMPT_TEMPLATE} value={settings.overrides.prompts?.designRecolor} disabled={busy}
            onChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, prompts: { ...s.overrides.prompts, designRecolor: v } } }))} />
        </Section>
        <Section label="previews">
          {(["checker", "blue", "fitError"] as const).map((k) => (
            <div key={k} className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">{k}</span>
              <Switch checked={settings.previews[k]} disabled={busy} onCheckedChange={(v) => setSettings((s) => ({ ...s, previews: { ...s.previews, [k]: v } }))} aria-label={`toggle ${k}`} />
            </div>
          ))}
        </Section>
      </div>
    </div>
  );
}

function PromptEdit({ label, def, value, onChange, disabled }: { label: string; def: string; value?: string; onChange: (v: string | undefined) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        {label && <span className="text-[10px] text-muted-foreground">{label}</span>}
        {value !== undefined && !disabled && <button className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => onChange(undefined)}>reset</button>}
      </div>
      <Textarea value={value ?? def} disabled={disabled} onChange={(e) => onChange(e.target.value)} rows={2} className="text-[10px] disabled:opacity-40" />
    </div>
  );
}
