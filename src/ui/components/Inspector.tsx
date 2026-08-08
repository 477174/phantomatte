// Research-mode inspector: event timeline + per-stage internals (prompts sent,
// raw classification args, estimated backgrounds, recolor variants, residual).

import { useStore } from "@/ui/store.ts";
import { rgbToHex } from "@/domain/color.ts";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "./primitives.tsx";
import { VariantThumb } from "./VariantThumb.tsx";

export function Inspector() {
  const { run } = useStore();

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader><CardTitle>Event timeline</CardTitle></CardHeader>
        <CardContent className="max-h-48 overflow-auto">
          {run.events.length === 0 ? (
            <p className="text-xs text-muted-foreground">Events appear here as the pipeline runs.</p>
          ) : (
            <ol className="flex flex-col gap-1 font-mono text-xs">
              {run.events.map((e, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="text-primary">{e.type}</span>
                  {e.detail && <span className="text-muted-foreground">{e.detail}</span>}
                </li>
              ))}
            </ol>
          )}
          {run.cancelled && <Badge className="mt-2 border-yellow-600/40 text-yellow-500">cancelled</Badge>}
          {run.error && <Badge className="mt-2 border-destructive/40 text-destructive">failed: {run.failedStage} — {run.error}</Badge>}
        </CardContent>
      </Card>

      {run.classification && (
        <Card>
          <CardHeader><CardTitle>Classification</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2 text-xs">
            <KV k="color_name" v={run.classification.colorName} />
            <KV k="is_graphic_design" v={String(run.classification.isGraphicDesign)} />
            <KV k="is_background_a_solid_color" v={String(run.classification.isBackgroundASolidColor)} />
            <KV k="has_translucid_object" v={String(run.classification.hasTranslucidObject)} />
            {run.classification.prompt && (
              <details className="mt-1">
                <summary className="cursor-pointer text-muted-foreground">developer prompt sent</summary>
                <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">{run.classification.prompt}</pre>
              </details>
            )}
            {run.classification.rawArguments != null && (
              <details>
                <summary className="cursor-pointer text-muted-foreground">raw tool arguments</summary>
                <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">{JSON.stringify(run.classification.rawArguments, null, 2)}</pre>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      {run.branch && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Branch</CardTitle>
            <Badge className="text-primary border-primary/40">{run.branch}</Badge>
          </CardHeader>
          <CardContent><p className="text-xs text-muted-foreground">{run.branchReason}</p></CardContent>
        </Card>
      )}

      {run.variants.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Recolor variants ({run.variants.length}/4)</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-2">
            {run.variants.map((v, i) => (
              <div key={i} className="flex flex-col gap-1">
                <VariantThumb image={v.image} />
                <span className="font-mono text-[11px] text-muted-foreground">{v.target.key} · {v.target.hex}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {run.estimatedBackgrounds && (
        <Card>
          <CardHeader><CardTitle>Estimated backgrounds</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {Object.entries(run.estimatedBackgrounds).map(([key, rgb]) => (
              <div key={key} className="flex items-center gap-2 text-xs">
                <span className="h-4 w-4 rounded border border-border" style={{ background: rgbToHex(rgb[0], rgb[1], rgb[2]) }} />
                <span className="font-mono text-muted-foreground">{key}</span>
                <span className="ml-auto font-mono">{rgbToHex(rgb[0], rgb[1], rgb[2])}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function KV({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between font-mono">
      <span className="text-muted-foreground">{k}</span>
      <span>{v}</span>
    </div>
  );
}
