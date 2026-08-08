// The flow-builder: every automatic decision made user-editable. Rendered as a
// vertical stack of stage cards (research-grade, accessible).

import { useStore } from "@/ui/store.ts";
import {
  DEFAULT_COLOR_TARGETS,
  type PipelineSettings,
} from "@/application/settings.ts";
import * as prompts from "@/domain/prompts.ts";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Switch, Textarea } from "./primitives.tsx";
import type { ColorClassification } from "@/domain/models.ts";
import type { ForceBranch } from "@/domain/pipeline.ts";

function StageCard({ title, badge, children }: { title: string; badge?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{title}</CardTitle>
        {badge && <Badge className="text-primary border-primary/40">{badge}</Badge>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

function pinRow(
  label: string,
  key: keyof ColorClassification,
  settings: PipelineSettings,
  set: (fn: (s: PipelineSettings) => PipelineSettings) => void,
) {
  const pinned = settings.overrides.classification?.[key];
  const isPinned = pinned !== undefined;
  return (
    <div className="flex items-center justify-between" key={key}>
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-muted-foreground">{isPinned ? String(pinned) : "auto"}</span>
        <Switch
          checked={isPinned ? Boolean(pinned) : false}
          onCheckedChange={(v) =>
            set((s) => ({
              ...s,
              overrides: { ...s.overrides, classification: { ...s.overrides.classification, [key]: v } },
            }))
          }
          aria-label={`pin ${label}`}
        />
        {isPinned && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              set((s) => {
                const c = { ...s.overrides.classification };
                delete c[key];
                return { ...s, overrides: { ...s.overrides, classification: c } };
              })
            }
          >
            unpin
          </Button>
        )}
      </div>
    </div>
  );
}

export function FlowBuilder() {
  const { settings, setSettings, run } = useStore();
  const o = settings.overrides;
  const targets = o.colorTargets ?? settings.colorTargets;

  return (
    <div className="flex flex-col gap-3">
      <StageCard title="1 · Classify" badge={run.classification ? "done" : "OpenAI"}>
        <p className="text-xs text-muted-foreground">
          Pin any flag to override the model. Pin all four to skip the OpenAI call entirely.
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="color-pin">color_name</Label>
          <Input
            id="color-pin"
            placeholder="auto (from model)"
            value={o.classification?.colorName ?? ""}
            onChange={(e) =>
              setSettings((s) => ({
                ...s,
                overrides: { ...s.overrides, classification: { ...s.overrides.classification, colorName: e.target.value || undefined } },
              }))
            }
          />
        </div>
        {pinRow("is_graphic_design", "isGraphicDesign", settings, setSettings)}
        {pinRow("is_background_a_solid_color", "isBackgroundASolidColor", settings, setSettings)}
        {pinRow("has_translucid_object", "hasTranslucidObject", settings, setSettings)}
      </StageCard>

      <StageCard title="2 · Branch" badge={run.branch ?? o.forceBranch ?? "auto"}>
        <Label>Force pipeline branch</Label>
        <div className="flex gap-2">
          {(["auto", "A", "B"] as ForceBranch[]).map((b) => (
            <Button
              key={b}
              size="sm"
              variant={(o.forceBranch ?? "auto") === b ? "default" : "outline"}
              onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, forceBranch: b } }))}
            >
              {b}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          A = recolor a design directly. B = pre-whiten then recolor onto 4 backgrounds (triangulation).
        </p>
      </StageCard>

      <StageCard title="3 · Backgrounds" badge={`${targets.length} targets`}>
        <p className="text-xs text-muted-foreground">The 4 solid colors the subject is composited over.</p>
        {targets.map((t, i) => (
          <div className="flex items-center gap-2" key={i}>
            <input
              type="color"
              value={t.hex.length === 7 ? t.hex : "#000000"}
              onChange={(e) => {
                const next = targets.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x));
                setSettings((s) => ({ ...s, overrides: { ...s.overrides, colorTargets: next } }));
              }}
              className="h-8 w-10 rounded border border-border bg-transparent"
              aria-label={`${t.key} color`}
            />
            <Input value={t.key} readOnly className="w-28 text-xs" />
            <Input
              value={t.hex}
              onChange={(e) => {
                const next = targets.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x));
                setSettings((s) => ({ ...s, overrides: { ...s.overrides, colorTargets: next } }));
              }}
              className="font-mono text-xs"
            />
          </div>
        ))}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setSettings((s) => ({ ...s, overrides: { ...s.overrides, colorTargets: DEFAULT_COLOR_TARGETS } }))}
        >
          reset to defaults
        </Button>
      </StageCard>

      <StageCard title="4 · Prompts">
        <PromptField label="Recolor (non-design)" def={prompts.PROMPT_TEMPLATE} value={o.prompts?.recolor}
          onChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, prompts: { ...s.overrides.prompts, recolor: v } } }))} />
        <PromptField label="Recolor (design)" def={prompts.DESIGN_PROMPT_TEMPLATE} value={o.prompts?.designRecolor}
          onChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, prompts: { ...s.overrides.prompts, designRecolor: v } } }))} />
        <PromptField label="Pre-whiten" def={prompts.PRE_WHITEN_PROMPT} value={o.prompts?.preWhiten}
          onChange={(v) => setSettings((s) => ({ ...s, overrides: { ...s.overrides, prompts: { ...s.overrides.prompts, preWhiten: v } } }))} />
      </StageCard>

      <StageCard title="5 · Previews">
        {(["checker", "blue", "fitError"] as const).map((k) => (
          <div className="flex items-center justify-between" key={k}>
            <Label>{k}</Label>
            <Switch checked={settings.previews[k]} onCheckedChange={(v) => setSettings((s) => ({ ...s, previews: { ...s.previews, [k]: v } }))} aria-label={`toggle ${k}`} />
          </div>
        ))}
      </StageCard>
    </div>
  );
}

function PromptField({ label, def, value, onChange }: { label: string; def: string; value?: string; onChange: (v: string | undefined) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <Label>{label}</Label>
        {value !== undefined && (
          <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>reset</Button>
        )}
      </div>
      <Textarea value={value ?? def} onChange={(e) => onChange(e.target.value)} rows={2} />
    </div>
  );
}
