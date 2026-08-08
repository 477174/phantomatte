# Phantomatte

**Recover real transparency from AI-generated images — in your browser, no backend.**

Phantomatte reconstructs a true alpha channel (including semi-transparent regions
like glass and hair) from image models that only output flat RGB. It uses
**4-background triangulation matting**: composite the same subject over four known
solid colors, then solve an over-determined least-squares system per pixel.

This is a **frontend-only** research app — it runs entirely on GitHub Pages, calls
**only** OpenAI and Google Gemini directly from your browser, and stores your API
keys only in `localStorage`. No server, no proxy, no telemetry.

## How it works

1. **Classify** (OpenAI Responses API) — predominant color + is-design / solid-bg /
   translucid flags.
2. **Branch** — a design on a non-solid background is recolored directly (A);
   everything else is pre-whitened then recolored onto 4 backgrounds (B).
3. **Recolor** (Gemini) — the subject over light-gray, dark-gray, green, pink.
4. **Solve** (pure TS, in a Web Worker) — least squares recovers per-pixel alpha +
   unmatted color, plus checker / blue / fit-error previews.

Every automatic decision is exposed and editable in the **research-mode
flow-builder**; the inspector shows the exact prompts sent, raw model output,
estimated backgrounds, recolor variants, and the fit-error map.

## Architecture

Hexagonal (ports & adapters) + event-driven, ported 1:1 from the original Python:

```
src/domain/        pure: solve, color, linalg, prompts, branch policy (no DOM/SDK)
src/application/   ports + event-emitting ExtractAlphaUseCase + settings
src/events/        typed EventBus + PipelineEvent union (drives the live UI)
src/adapters/      openai / gemini / canvas-codec / indexeddb / worker / clock
src/workers/       solve.worker (pure domain, off the main thread)
src/composition/   the single wiring root (lazy-loads the SDKs)
src/ui/            React + Tailwind + shadcn-style research UI
```

The domain layer's purity is enforced by an eslint boundary rule **and** an
architecture test.

## Develop

```bash
bun install
bun run dev        # local dev
bun run typecheck
bun run lint
bun test           # vitest: unit / contract / integration / regression
bun run test:e2e   # playwright, mocked providers
bun run build      # static bundle for GitHub Pages
```

The numeric solve is verified against golden fixtures exported from the original
NumPy implementation (`fixtures/solve/`).

## Privacy

Your OpenAI and Gemini API keys live only in this browser and are sent only to
`api.openai.com` and `generativelanguage.googleapis.com`. Anyone can read a
browser app's outgoing requests — this is a BYOK research tool; use a scoped key.

## License

See `LICENSE`.
