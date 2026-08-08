import { Card, CardContent, CardHeader, CardTitle } from "./primitives.tsx";

export function About() {
  return (
    <Card>
      <CardHeader><CardTitle>What is this?</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
        <p>
          <span className="text-foreground">Phantomatte</span> recovers real transparency (a true alpha
          channel) from AI image generators that only output flat RGB. It runs entirely in your browser —
          no backend, no proxy. Your API keys never leave this tab except to OpenAI and Google directly.
        </p>
        <p className="text-foreground font-medium">The method — 4-background triangulation matting</p>
        <p>
          An image classifier (OpenAI) decides whether the subject is a graphic design on a non-solid
          background (Branch A → recolor directly) or anything else (Branch B → remove the background, then
          composite the subject over four known solid colors: light gray, dark gray, green, pink). Because
          the same foreground appears over four different backgrounds, an over-determined least-squares
          solve (12 equations, 4 unknowns per pixel) recovers the true per-pixel alpha and unmatted color —
          including semi-transparent regions like glass and hair that binary background removers destroy.
        </p>
        <p className="text-foreground font-medium">Research mode</p>
        <p>
          Every automatic decision is exposed and editable: pin the classifier flags, force a branch, edit
          the four background colors and the exact prompts, toggle previews. The inspector shows the real
          prompts sent, the raw model output, the estimated backgrounds, the recolor variants, and the
          least-squares fit-error map — the internals are the feature.
        </p>
      </CardContent>
    </Card>
  );
}
