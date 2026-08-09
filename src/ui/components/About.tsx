export function About() {
  return (
    <div className="flex flex-col gap-3 text-sm text-muted-foreground">
      <p>
        <span className="text-foreground">Phantomatte</span> recovers real transparency (a true alpha
        channel) from AI image generators that only output flat RGB. It runs entirely in your browser —
        no backend, no proxy. Your API keys never leave this tab except to OpenAI and Google directly.
      </p>
      <p className="font-medium text-foreground">The method — 4-background triangulation matting</p>
      <p>
        A classifier (OpenAI) picks the branch. Both branches recolor the subject over four known solid
        colors (light gray, dark gray, green, pink) and then run the same triangulation solve — the only
        difference is the pre-step: Branch B first removes the background (pre-whiten), while Branch A
        (a graphic design already on a non-solid background) skips that and recolors directly. Because
        the same foreground appears over four different backgrounds, an over-determined least-squares
        solve (12 equations, 4 unknowns per pixel) recovers the true per-pixel alpha and unmatted color —
        including semi-transparent regions like glass and hair that binary background removers destroy.
      </p>
      <p className="font-medium text-foreground">Research mode</p>
      <p>
        Every automatic decision is exposed and editable in the flow builder: pin the classifier flags,
        force a branch, edit the four background colors and the exact prompts, toggle previews. The
        inspector shows the real prompts sent, raw model output, estimated backgrounds, the recolor
        variants, and the least-squares fit-error map — the internals are the feature.
      </p>
    </div>
  );
}
