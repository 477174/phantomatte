import { useState } from "react";
import { useStore } from "@/ui/store.ts";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "./primitives.tsx";

export function KeysDialog({ onClose }: { onClose?: () => void }) {
  const { keys, setKeys, clearKeys } = useStore();
  const [openai, setOpenai] = useState(keys.openai);
  const [gemini, setGemini] = useState(keys.gemini);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Bring your own keys</CardTitle>
          <p className="text-xs text-muted-foreground">
            Your keys are stored only in this browser (localStorage) and are sent{" "}
            <span className="text-foreground">only</span> to OpenAI and Google — never to any other server.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="openai-key">OpenAI API key</Label>
            <Input id="openai-key" type="password" placeholder="sk-…" value={openai} onChange={(e) => setOpenai(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="gemini-key">Gemini API key</Label>
            <Input id="gemini-key" type="password" placeholder="AIza…" value={gemini} onChange={(e) => setGemini(e.target.value)} />
          </div>
          <div className="flex justify-between gap-2 pt-2">
            <Button variant="ghost" onClick={() => { clearKeys(); setOpenai(""); setGemini(""); }}>
              Clear
            </Button>
            <Button
              disabled={!openai || !gemini}
              onClick={() => {
                setKeys({ openai, gemini });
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
