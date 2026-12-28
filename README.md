<p align="center">
  <img src="public/phantomatte_logo.webp" alt="Phantomatte" width="420" />
</p>

<p align="center">
  <strong>True translucent alpha extraction — physics, not guessing. Frontend-only, Web Worker solver, zero backend.</strong>
</p>

<p align="center">
  <a href="https://477174.github.io/phantomatte/"><img src="https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-3BA9DD?logo=githubpages&logoColor=white" alt="Live Demo" /></a>
  <a href="https://github.com/477174/phantomatte/actions/workflows/ci.yml"><img src="https://github.com/477174/phantomatte/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/477174/phantomatte/actions/workflows/pages.yml"><img src="https://github.com/477174/phantomatte/actions/workflows/pages.yml/badge.svg" alt="Deploy to GitHub Pages" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/477174/phantomatte/tree/v0.2.0"><img src="https://img.shields.io/badge/Python%20CLI-v0.2.0-gray?logo=python" alt="Python v0.2.0" /></a>
</p>

> **Try it with zero API keys:** Open the [live app on GitHub Pages](https://477174.github.io/phantomatte/) and click **"Try interactive demo (no keys)"** to watch the real TypeScript least-squares solver run in a Web Worker over a pre-recorded trace.

## Visual Proof

| 1. Input (opaque scene) | 2. Four solid recolors | 3. Solved RGBA on checker |
| :---: | :---: | :---: |
| <img src="docs/assets/input.png" width="260" alt="Input ribbed crystal glass in cluttered room" /> | <img src="docs/assets/recolors-grid.png" width="260" alt="Four target backgrounds" /> | <img src="docs/assets/result-checker.png" width="260" alt="Final matte over checkerboard" /> |

| 4. Continuous alpha matte | 5. Per-pixel fit-error residual |
| :---: | :---: |
| <img src="docs/assets/alpha-matte.png" width="260" alt="Extracted alpha matte" /> | <img src="docs/assets/fit-error.png" width="260" alt="Per-pixel fit error map" /> |

*Recovered backgrounds by the pure TypeScript solver vs. requested targets:*
`#d8d8d8` → `[218, 218, 218]` · `#2A2A2A` → `[43, 43, 43]` · `#00b45a` → `[0, 176, 86]` · `#f26fb0` → `[244, 110, 174]`

*(Demo transparency: the classification trace was captured live from `gemini-3.5-flash-lite` + TypeSafe `jev-1.16.0` — see `public/demo/manifest.json`. Because Google AI Studio's Free Tier sets `limit: 0` on `gemini-3.1-flash-image`, the 5 image edits were pre-rendered once with Phantomatte's exact prompt templates using a multimodal image-edit model.)*

---

## Why 4 Backgrounds? (Origin & First-Principles Intuition)

Phantomatte started from a simple physical question before newer multimodal models supported native translucent matting:

1. *In real life, how can you tell if part of an object is translucent?* You change the background behind it.
2. *If an image model understands the scene and swaps the background to solid colors, can we recover per-pixel alpha from the variation?*
3. Testing only **black and white** works for simple transparency, but breaks down on specular highlights and shadows.
4. Adding **two chromatic backgrounds with comparable overall luminance** (`#00b45a` green and `#f26fb0` pink) creates a common denominator for separating color shifts from transparency — while keeping light gray (`#d8d8d8`) and dark gray (`#2A2A2A`) preserves shadows and highlights.

From those first-principles constraints and strict hexagonal-architecture rules (no magic numbers, decoupled ports, off-main-thread execution), the over-determined linear least-squares solver was formalized via AI-assisted engineering and verified against golden fixtures exported from the original NumPy implementation (`fixtures/solve/`).

## 2026 Context & Honest Trade-offs

Modern multimodal image models can now generate transparent/alpha outputs natively in many workflows. Phantomatte remains useful as a **research workbench and engineering reference** because it provides:

- **Deterministic diagnostics:** the per-pixel residual map (`fit-error.png`) explicitly shows where the generative edits drifted from the linear compositing model (instead of silently returning a bad cutout).
- **Split natural-language vs. System-One decisions:** open-ended predominant color naming runs on a lightweight generative model (`gemini-3.5-flash-lite` or `gpt-5-nano`), while the 3 boolean routing flags (`is_graphic_design`, `is_background_a_solid_color`, `has_translucid_object`) run on calibrated **zero-output-token decision models** (`gemini-decision-2` or TypeSafe `jev-1.16.0`).
- **Single-key BYOK option:** Google Gemini alone covers color naming, boolean decisions, and image editing — no multi-vendor setup required unless you want to compare providers side by side.
- **Full stage observability:** every prompt, raw model decision probability, estimated background RGB, token count, and cost breakdown is exposed live.

---

## Architecture

Hexagonal (Ports & Adapters) + event-driven, completely frontend-only with lazy-loaded vendor SDK chunks:

```mermaid
flowchart LR
  UI["React UI + Zustand Store<br/>(Live Event Stream & Flow Builder)"] --> UC["ExtractAlphaUseCase<br/>(Application Core)"]
  UC --> C["PredominantColorPort<br/>Gemini 3.5 Flash-Lite / OpenAI gpt-5-nano"]
  UC --> D["ImageFlagsDecisionPort<br/>Gemini Decision 2 / TypeSafe Jev 1.16"]
  UC --> E["ImageEditorPort<br/>Gemini 3.1 Flash Image"]
  UC --> S["SolvePort (Web Worker)<br/>Pure TS 4-Background Solver"]
  C -.->|parallel| UC
  D -.->|parallel| UC
  S --> P["RGBA + Alpha + Fit Error + Previews"]
```

```text
src/
├── domain/        pure: compositing solve, color math, pixel bounds, prompts, pricing (no DOM/SDK)
├── application/   ports (PredominantColorPort, ImageFlagsDecisionPort, ImageEditorPort, SolvePort) + use case
├── events/        typed EventBus + PipelineEvent union (drives the live UI)
├── adapters/      outbound: geminiColorNamer, openaiClassifier, geminiDecision, jevDecision,
│                  compositeClassifier, geminiEditor, demoProvider, canvasCodec, indexedDb, worker clients
├── workers/       solve.worker (off-thread math) & decode.worker (off-thread session restore bitmaps)
├── composition/   single wiring root (lazy-loads SDKs so landing page stays fast)
└── ui/            React + Tailwind + Radix research workbench
```

Domain purity and off-main-thread hydration invariants are enforced automatically by ESLint rules and architecture tests (`tests/architecture/boundaries.test.ts` and `tests/architecture/hydrationOffThread.test.ts`).

### Live Verification Snapshot (Ribbed Crystal Glass Input)

| Stage / Model | Latency | Output | Tokens |
| :--- | :---: | :--- | :---: |
| `gemini-3.5-flash-lite` (color naming) | `2062 ms` | `"gray"` | `1164 in / 62 out` |
| `gemini-decision-2` (System-One flags) | `820 ms` | `design: false (0.01)` · `solid: false (0.005)` · `translucid: true (0.99)` | `853 in / 0 out` |
| `jev-1.16.0` (TypeSafe System-One flags) | `284 ms` | `design: false (0.13)` · `solid: false (0.04)` · `translucid: true (0.98)` | `2096 in / 65 out` *(output billed $0)* |

> **Jev image constraint:** TypeSafe Jev rejects images outside `280×280`–`1568×1568` (`78,400–2,458,624` px). `JevFlagDecider` automatically normalizes out-of-range inputs with `fitDimensionsWithinPixelBounds` before encoding.

---

## Develop & Test

Requires [Bun](https://bun.sh/).

```bash
bun install --frozen-lockfile
bun run dev        # local Vite dev server
bun run typecheck  # tsc --noEmit
bun run lint       # eslint (includes hexagonal boundary rules)
bun run test       # vitest (unit, contract, architecture, UI) — use `bun run test`, NOT `bun test`
bun run test:e2e   # playwright E2E (mocked providers + zero-key interactive demo)
bun run build      # production bundle (defaults to VITE_BASE=/phantomatte/)
```

> **Legacy Python CLI & library:** The original Python + NumPy implementation is preserved intact on git tag [`v0.2.0`](https://github.com/477174/phantomatte/tree/v0.2.0).

## Privacy & BYOK

This is a **100% client-side** research tool — there is no backend, proxy, or telemetry. API keys are stored only in your browser's `localStorage` and sent directly to the providers you select:

- `generativelanguage.googleapis.com` (Google Gemini — color naming, Decision 2, image editing)
- `api.openai.com` (optional — OpenAI predominant color naming)
- `api.typesafe.ai` (optional — TypeSafe Jev boolean flag decisions)

Use scoped keys with spending limits when testing in a browser environment.

## License

[MIT](LICENSE)
