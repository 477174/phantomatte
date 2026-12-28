import { useState } from "react";
import type { ColorNamerProvider, DecisionProvider } from "@/application/settings.ts";
import { hasRequiredKeys, useStore } from "@/ui/store.ts";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "./primitives.tsx";

export function KeysDialog({ onClose }: { onClose?: () => void }) {
  const { keys, settings, setKeys, clearKeys, setSettings } = useStore();
  const [openai, setOpenai] = useState(keys.openai);
  const [gemini, setGemini] = useState(keys.gemini);
  const [typesafe, setTypesafe] = useState(keys.typesafe);
  const [colorNamer, setColorNamer] = useState<ColorNamerProvider>(settings.providers.colorNamer);
  const [flagDecider, setFlagDecider] = useState<DecisionProvider>(settings.providers.flagDecider);

  const draftKeys = { openai, gemini, typesafe };
  const draftSettings = { ...settings, providers: { colorNamer, flagDecider } };
  const canSave = hasRequiredKeys(draftKeys, draftSettings);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Bring your own keys</CardTitle>
          <p className="text-xs text-muted-foreground">
            Your keys are stored only in this browser (localStorage) and are sent{" "}
            <span className="text-foreground">only</span> to the providers you select (Google Gemini, OpenAI, or TypeSafe) — never to any other server.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-md bg-muted/40 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">Color naming</span>
              <div className="flex gap-1">
                <Button size="sm" variant={colorNamer === "gemini" ? "default" : "outline"} onClick={() => setColorNamer("gemini")}>
                  Gemini 3.5 Flash-Lite
                </Button>
                <Button size="sm" variant={colorNamer === "openai" ? "default" : "outline"} onClick={() => setColorNamer("openai")}>
                  OpenAI gpt-5-nano
                </Button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">Boolean flags</span>
              <div className="flex gap-1">
                <Button size="sm" variant={flagDecider === "gemini-decision" ? "default" : "outline"} onClick={() => setFlagDecider("gemini-decision")}>
                  Gemini Decision 2
                </Button>
                <Button size="sm" variant={flagDecider === "typesafe-jev" ? "default" : "outline"} onClick={() => setFlagDecider("typesafe-jev")}>
                  TypeSafe Jev 1.16
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="gemini-key">Gemini API key (required)</Label>
            <Input id="gemini-key" type="password" placeholder="AIza…" value={gemini} onChange={(e) => setGemini(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="openai-key">
              OpenAI API key {colorNamer === "openai" ? "(required)" : "(optional)"}
            </Label>
            <Input id="openai-key" type="password" placeholder="sk-…" value={openai} onChange={(e) => setOpenai(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="typesafe-key">
              TypeSafe API key {flagDecider === "typesafe-jev" ? "(required)" : "(optional)"}
            </Label>
            <Input id="typesafe-key" type="password" placeholder="ts-…" value={typesafe} onChange={(e) => setTypesafe(e.target.value)} />
          </div>

          <div className="flex justify-between gap-2 pt-2">
            <Button variant="ghost" onClick={() => { clearKeys(); setOpenai(""); setGemini(""); setTypesafe(""); }}>
              Clear
            </Button>
            <Button
              disabled={!canSave}
              onClick={() => {
                setSettings((s) => ({ ...s, providers: { colorNamer, flagDecider } }));
                setKeys(draftKeys);
                onClose?.();
              }}
            >
              Save keys
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
