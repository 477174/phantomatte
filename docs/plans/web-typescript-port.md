# Plan — Phantomatte Web (TypeScript, frontend-only, GitHub Pages)

> Authored inhabiting the **Prometheus** role: a concrete, numbered, verifiable
> implementation plan. Every step names files, symbols, and an agent-checkable
> criterion. Nothing here is executed during development — see **§0 Execution
> Protocol**. Architecture: **hexagonal (ports & adapters) + event-driven**.

---

## 0. Execution Protocol (MANDATORY — read first)

Strict order; **test execution is deferred**:

1. **Build everything first** — all production code AND all tests (unit,
   contract, integration, regression, e2e) written to completion. **Do not run
   any test, linter, type-check, dev server, or build during this phase.**
2. **Then enter the verification loop**:
   ```
   loop:
     bun run typecheck && bun run lint && bun test        # unit/contract/integration/regression
     bun run test:e2e                                     # Playwright, mocked providers
     if failures -> fix (code or test, whichever is wrong) -> repeat
   until: all green AND a manual live smoke (real BYOK keys) produces a matte
   ```
3. **Finish** — when the suite is green and the live smoke succeeds.

Worktree: `/var/html/personal/predominant_recolor_project-web` on branch
`feat/web-typescript`. The Python source is being **replaced**; it survives in
git history only (do NOT keep `src/phantomatte/**` Python in the new tree —
remove it in the final cleanup wave). No `--no-verify`, no CI-skip, no hook
bypass (runtime-blocked anyway).

---

## 1. Goal & Scope

Port the **entire shipping Python pipeline (master)** to a **frontend-only
React + TypeScript** app, hostable on **GitHub Pages**, BYOK (user supplies
OpenAI + Gemini keys), no backend, no proxy — the browser calls the two vendor
APIs directly (CORS verified: both allow `*.github.io` origins, `authorization`
/ `x-goog-api-key` headers echoed).

**In scope (all of it):**
- Faithful port of the domain solve + the 2-branch pipeline (Branch A / Branch B
  with **4 separate Gemini recolor calls** — master's behavior; the mold
  experiment stays in history only).
- Full **UI/UX**: dark research-lab aesthetic, Tailwind + shadcn/ui.
- **Research-mode flow-builder**: every currently-automatic decision is
  user-editable — override classifier flags, choose the branch manually, edit
  the 4 color-target hexes, edit prompts, toggle previews; live intermediate
  previews at every stage; show the actual prompts sent, estimated backgrounds,
  residual / fit-error maps.
- BYOK key entry, stored in **localStorage**; images/results in **IndexedDB**.
- The alpha solve runs in a **Web Worker** (non-blocking).
- GitHub Pages deploy via GitHub Actions.

**Out of scope:** any server, the Python CLI/batch/filesystem sink, the legacy
`four_bg_fit.py`/root `models.py` shim, the mold single-shot path.

**Non-negotiable invariants:**
- No network calls except `api.openai.com` and `generativelanguage.googleapis.com`.
- Keys never leave the browser except to those two vendors.
- Domain layer stays pure (no DOM, no fetch, no SDK).

---

## 2. Known Facts (verified against the Python source)

- **OpenAI**: Python uses `openai` SDK, **Responses API**:
  `client.responses.create({model, instructions, input:[{role,content:[{type:"input_image", image_url, detail}]}], tools:[_TOOL_SCHEMA], tool_choice})`.
  The tool is a **strict function schema** `submit_predominant_color` returning
  `color_name, is_graphic_design, is_background_a_solid_color,
  has_translucid_object` (+ per-field justificatives). TS twin: **`openai`**
  npm, identical `responses.create` shape, `dangerouslyAllowBrowser: true`.
- **Gemini**: Python uses `google-genai`:
  `genai.Client(api_key).models.generate_content({contents:[prompt, image]})`,
  reads `part.inline_data` / `part.as_image()`. TS twin: **`@google/genai`**,
  `new GoogleGenAI({apiKey}).models.generateContent({model, contents})`, image
  out via `part.inlineData.data` (base64).
- **Pipeline branch** (`use_cases.py`): classify → if
  `is_graphic_design AND NOT is_background_a_solid_color` → **Branch A**
  (source=input, predominant=color_name, is_design=False, no pre-whiten); else →
  **Branch B** (pre_whiten, source=pre-whitened, predominant="branco",
  is_design=True). Then **for each of 4 color targets**: recolor → collect
  variants → `solve_rasters` → previews.
- **Prompts** (`prompts.py`, frozen strings): `PROMPT_TEMPLATE`,
  `DESIGN_PROMPT_TEMPLATE`, `PRE_WHITEN_PROMPT`, `TRANSLUCIDNESS_PROMPT`,
  `DEVELOPER_PROMPT`, `TOOL_NAME`. `build_recolor_prompt` (design→drop
  predominant), `build_pre_whiten_prompt` (skip translucidness iff
  `not has_translucid AND is_graphic_design`).
- **Domain solve** (`compositing.py`): `srgb_to_linear`, `linear_to_srgb`,
  `border_mask`, `make_checkerboard`, `composite_rgba_over_bg`, `solve`
  (4-band → RGBA8 + alpha8 + residual + estimated_backgrounds via
  `np.linalg.pinv` of a 12×4 matrix, per-pixel least squares), preview renders
  (`render_checker_preview` [230/185 gray, size 32], `render_blue_preview`
  [85,135,230], `render_fit_error_map`).
- **Color targets** (`settings.py`): light_gray `#d8d8d8`, dark_gray `#2A2A2A`,
  green `#00b45a`, pink `#f26fb0`.
- **Toolchain**: **bun**, Node 24 available. Vite + React + TS, Tailwind,
  shadcn/ui, Playwright, Vitest.
- Byte-exact golden CANNOT survive (JS float paths differ from numpy). We assert
  **numeric equivalence within tolerance** + **algebraic invariants** instead.
- **CORS — verified endpoints (browser preflight from a `github.io` origin):**
  - `POST /v1/responses` (the classifier's REAL endpoint): `allow-origin: *`,
    `allow-headers: authorization,content-type`. ✅ (BLOCK-1 cleared — the
    Responses API, not just chat/completions, is browser-callable with an
    image-bearing JSON body.)
  - `POST /v1/chat/completions`, `POST /v1/images/edits`: ✅ (allow-origin `*`
    or origin-reflected, `authorization,content-type`).
  - Gemini `generativelanguage.googleapis.com …:generateContent`: ✅
    (origin-reflected, `content-type,x-goog-api-key`).
  Re-confirmed by the live smoke (§9.5); no proxy needed.

---

## 3. Architecture

### 3.1 Hexagonal layering (mirrors Python, in TS)

```
src/
  domain/                 # PURE: no DOM, no fetch, no SDK, no Web APIs
    models.ts             # RasterImage, ColorClassification, ColorTarget,
                          #   RecolorResult, PreWhitenResult, SolveOutput,
                          #   ExtractionResult (typed, immutable)
    errors.ts             # PhantomatteError hierarchy
    color.ts              # srgb<->linear, hex<->rgb
    compositing.ts        # solve(), border_mask, checkerboard, previews
    linalg.ts             # pinv(12x4) + matmul helpers (pure, typed-array)
    prompts.ts            # frozen prompt constants + builders
    pipeline.ts           # pure branch/orchestration policy (decides A vs B,
                          #   effective color, is_design) — NO IO
  application/
    ports.ts              # interfaces: ImageEditorPort, ColorClassifierPort,
                          #   ImageCodecPort, ArtifactSinkPort, ClockPort,
                          #   EventBusPort
    settings.ts           # PipelineSettings (color targets, preview toggles,
                          #   + NEW overrides for the flow-builder)
    extractAlphaUseCase.ts# ExtractAlphaUseCase — orchestration, emits events,
                          #   depends ONLY on ports
  adapters/
    inbound/              # driving: React app is the inbound adapter
    outbound/
      openaiClassifier.ts # ColorClassifierPort via openai SDK (browser)
      geminiEditor.ts     # ImageEditorPort via @google/genai (browser)
      canvasCodec.ts      # ImageCodecPort via Canvas/ImageBitmap (decode/encode)
      indexedDbSink.ts    # ArtifactSinkPort -> IndexedDB
      memorySink.ts       # ArtifactSinkPort spy (tests + research inspector)
      systemClock.ts      # ClockPort
      workerSolveClient.ts# posts to the Web Worker, awaits SolveOutput
  composition/
    container.ts          # composition root: env/settings -> wired use case
  events/
    eventBus.ts           # typed pub/sub (EventBusPort impl)
    events.ts             # PipelineEvent union (see §3.2)
  workers/
    solve.worker.ts       # runs domain compositing.solve off the main thread
  ui/                     # React + Tailwind + shadcn (inbound adapter)
  testing/                # shipped fakes: DeterministicEditor, ScriptedClassifier
  main.tsx, App.tsx
```

**Dependency rule (enforced by lint boundaries, §7.9):** `ui → application →
domain`; `adapters → application (ports) + domain`; **domain imports nothing but
domain**. No `fetch`/DOM/SDK symbols allowed under `domain/`.

### 3.2 Event-driven layer

The use case is **event-emitting**; the UI subscribes (never polls). This is
what powers the live-intermediate-preview research UX.

`EventBusPort`: `emit(e: PipelineEvent)`, `on(type, handler): unsubscribe`.
Typed events (`events.ts`):
```
PipelineStarted { runId, imageId, settings }
ClassificationStarted { runId }
ClassificationCompleted { runId, classification, rawArguments, prompt }
BranchSelected { runId, branch:'A'|'B', effectiveColor, isDesign, reason }
PreWhitenStarted / PreWhitenCompleted { runId, image, prompt }
RecolorStarted { runId, target }
RecolorCompleted { runId, target, image, prompt }
SolveStarted { runId }
SolveProgress { runId, fraction }         # from the worker
SolveCompleted { runId, solveOutput }
PreviewRendered { runId, kind, image }
PipelineCompleted { runId, result }
PipelineFailed { runId, stage, error }
PipelineCancelled { runId, stage }        # distinct from failed (CONTRA-1)
ProviderRetry { runId, stage, attempt, delayMs, reason }  # rate-limit backoff (GAP-2)
```
The `ArtifactSinkPort` still records JSON/images (parity with Python), but the
**live UI is driven by events**, decoupled from persistence.

### 3.3 Flow-builder = settings + manual overrides

`PipelineSettings` gains an **overrides** object so every auto-decision is
user-controllable:
```
overrides: {
  classification?: Partial<ColorClassification>  // pin any flag
  forceBranch?: 'A' | 'B' | 'auto'
  colorTargets?: ColorTarget[]                    // edit the 4 hexes/keys
  prompts?: { recolor?, designRecolor?, preWhiten?, translucidness?, developer? }
  previews: { checker: bool, blue: bool, fitError: bool }
  imageDetail?: 'high'|'low'|'auto'
  retryBudget?: number                            // GAP-2, default 3
}
```
The use case consults overrides before calling a port (e.g. skip the OpenAI call
entirely if classification is fully pinned). This keeps the flow-builder logic in
the **pure pipeline policy** (`domain/pipeline.ts` + use case), not the UI.

### 3.4 Persistence budget (GAP-3)

`indexedDbSink` stores full-res RGBA + 4 variants + previews per run — unbounded
growth hits browser quota. Policy: a **capped ring of runs** (default N=20,
setting); on write, evict the oldest beyond the cap. Optionally downscale stored
thumbnails and keep only the final RGBA + alpha at full res (previews
regenerable). Tested in §7.3 (sink quota).

### 3.5 Scope note — flow-builder fidelity (CREEP-1, conscious call)

The full editable **node-graph** flow-builder (§4.10) is the highest-effort,
highest-uncertainty UI surface and lands in the same no-execution build as the
hand-ported numerics. This is an accepted, deliberate cost (user chose full
fidelity). Contingency if the loop over-runs: the SAME research UX (per-stage
editing + live previews) can degrade to a **stepper/accordion** of stages
without losing any capability — only the visual graph. Not a scope cut now; a
named fallback.

---

## 4. Detailed Design (module-by-module port)

### 4.1 `domain/color.ts`, `domain/linalg.ts` (pure)
- `srgbToLinear(x)`, `linearToSrgb(x)` — exact port of the piecewise formulas.
- `hexToRgb`, `rgbToHex`.
- `pinv12x4(A)` — pseudo-inverse of the fixed 12×4 band matrix via normal
  equations `(AᵀA)⁻¹Aᵀ` (4×4 inverse — closed-form/Gauss-Jordan). Pure typed
  arrays. Unit-tested against known small cases.

### 4.2 `domain/compositing.ts` (pure — the hard port)
Port `solve(stack: Uint8 bands[4], keys)` → `SolveOutput`:
- `borderMask(h,w)` (exact index arithmetic from Python).
- per-band median over the border mask → `bg_rgb`.
- build 12×4 `A`, `pinv`, per-pixel `y @ pinvᵀ` → premult RGB + alpha, clip,
  unpremultiply, `linearToSrgb`, pack RGBA8 + alpha8; residual = RMS of
  `y - x@Aᵀ`. Operate on `Float64Array`/`Uint8ClampedArray`.
- `makeCheckerboard(h,w,32)` (c1=230, c2=185), `compositeRgbaOverBg`,
  `renderCheckerPreview`, `renderBluePreview([85,135,230])`,
  `renderFitErrorMap`.
- **Runs inside the worker**; also directly unit-testable (pure, no DOM).

### 4.3 `domain/prompts.ts` (pure, frozen)
Byte-exact copies of the 6 constants + `buildRecolorPrompt`,
`buildPreWhitenPrompt`. Regression-tested against the exact strings (§7.4).

### 4.4 `domain/pipeline.ts` (pure policy)
`decideBranch(classification, overrides) -> { branch, source:'input'|'prewhiten',
predominantColor, isDesign, reason }`. Reproduces `use_cases.py:41` truth table.
No IO. Fully unit-tested (truth-table parametrized).

### 4.5 `application/ports.ts`
```
// All provider-facing methods take an AbortSignal (CONTRA-1 / GAP-1): the UI's
// Cancel aborts in-flight fetches to both vendors and yields PipelineCancelled.
interface ColorClassifierPort { classify(img, signal?): Promise<ClassificationResult> }
interface ImageEditorPort {
  preWhiten(img, {hasTranslucidObject, isGraphicDesign}, signal?): Promise<PreWhitenResult>
  recolor(img, {predominantColor, target, isDesign}, signal?): Promise<RecolorResult>
}
interface ImageCodecPort { decode(bytes): Promise<RasterImage>; encode(img, fmt?): Promise<Blob> }
interface ArtifactSinkPort { recordJson(key, payload): Promise<void>; recordImage(key, img): Promise<void> }
interface ClockPort { nowUtcStamp(): string }
interface EventBusPort { emit(e): void; on(type, h): () => void }
interface SolvePort { solve(bands, keys, onProgress?, signal?): Promise<SolveOutput> }  // worker-backed
```

**Rate-limit policy (GAP-2):** the two real adapters wrap each vendor call in a
bounded exponential backoff (jitter, honour `Retry-After` / `x-ratelimit-*`
headers) for 429/5xx only; each retry emits `ProviderRetry`. Non-retryable
(400/401/content-policy) fail immediately -> `PipelineFailed`. Retry budget is a
setting (default 3). Branch B fires 5 sequential calls, so this is mandatory,
not optional. Fakes never retry (deterministic tests).

**Cancellation:** the use case owns one `AbortController` per run; Cancel aborts
it, every awaited port receives the signal, in-flight fetches abort, the use case
emits `PipelineCancelled{stage}` (NOT `PipelineFailed`) and stops.

### 4.6 `application/extractAlphaUseCase.ts`
Async port of `ExtractAlphaUseCase.execute`:
1. resolve classification (call `ColorClassifierPort` OR use pinned overrides);
   emit `ClassificationCompleted`.
2. `decideBranch` → emit `BranchSelected`.
3. Branch B → `preWhiten` (emit events, record sink).
4. for each target → `recolor` (emit `RecolorStarted/Completed`, record).
5. `SolvePort.solve(...)` (worker) with progress events → `SolveCompleted`.
6. render previews (gated by settings) → emit `PreviewRendered`.
7. build `ExtractionResult` → emit `PipelineCompleted`.
Failures → emit `PipelineFailed` with stage; never throw raw SDK errors.

### 4.7 Outbound adapters
> Both adapters are written against the **W-A-verified** JS-SDK shapes
> (`openai@7.4.0`, `@google/genai@2.16.0`) — see §6.0. **Lazy-loaded (W-2):**
> both are dynamic-`import()`ed only when a run starts, so the landing page
> bundle excludes the ~98 KB-gzip of SDKs.
- **`openaiClassifier.ts`**: `new OpenAI({apiKey, dangerouslyAllowBrowser:true})`,
  `responses.create` with the ported `_TOOL_SCHEMA` (verbatim JSON),
  `input_image` data-URI from `canvasCodec.encode`. Parse `response.output`
  (`ResponseOutputItem[]`) for the item with `type==='function_call'` and
  `name===TOOL_NAME`; `JSON.parse(item.arguments)`; lower-case color_name. Wrap
  errors → `ClassificationError`. Expose `lastRawArguments` for the inspector.
- **`geminiEditor.ts`**: `new GoogleGenAI({apiKey})`,
  `models.generateContent({model, contents:[prompt, {inlineData:{mimeType,data}}]})`;
  read the first part whose `inlineData` is a `Blob {data:base64, mimeType}` →
  decode base64 → bytes → `RasterImage` via codec.
  `buildRecolorPrompt`/`buildPreWhitenPrompt`. Wrap → `EditError`.
- **`canvasCodec.ts`**: decode via `createImageBitmap(blob)` → draw to
  `OffscreenCanvas` → `getImageData` → RasterImage (RGBA Uint8). Encode via
  canvas `convertToBlob({type})`. Handles RGB/RGBA.
- **`workerSolveClient.ts`**: implements `SolvePort`; transfers band buffers to
  `solve.worker.ts`, relays `SolveProgress`, resolves `SolveOutput`.
- **`indexedDbSink.ts`**: `ArtifactSinkPort` → IndexedDB object stores
  (`runs`, `artifacts`). **`memorySink.ts`**: in-memory spy (tests + inspector).

### 4.8 `workers/solve.worker.ts`
Imports ONLY `domain/compositing.ts` + `domain/linalg.ts` (pure). Receives
`{bands, keys}` (transferables), posts progress + final `SolveOutput`. No SDK,
no DOM. This is the "~1s off the main thread" boundary.

### 4.9 `testing/` fakes (shipped, production-importable)
- `DeterministicEditor`: analytically composites a known RGBA truth over each
  target (linear-light) so the solve recovers known alpha — exact port of the
  Python fake. `preWhiten` preserves/creates alpha.
- `ScriptedClassifier`: returns a fixed `ColorClassification`.
- Used by composition under a `provider=fake` flag AND by the whole test suite.

### 4.10 UI (React + Tailwind + shadcn) — the full experience
Design language: **dark research-lab** — near-black canvas, mono/grotesk type,
restrained accent (single hue), generous whitespace, motion only to reveal state.
shadcn primitives (Button, Card, Dialog, Tabs, Slider, Switch, Tooltip, Sonner,
Resizable, ScrollArea, Badge, Popover, Command).

Screens / regions:
- **Onboarding / Keys**: BYOK dialog — OpenAI + Gemini key inputs, "keys stay in
  your browser; sent only to OpenAI/Google directly" copy, localStorage persist,
  validate with a cheap ping (optional), clear-keys button.
- **Workbench (main)**: 3-pane resizable —
  1. **Input & Flow** (left): drop/upload image, thumbnail; the **flow-builder**
     — a vertical node graph of the pipeline stages (Classify → Branch → [Pre-
     whiten] → Recolor×4 → Solve → Previews). Each node is editable: pin
     classifier flags (switches), force branch (segmented control), edit the 4
     color targets (hex pickers + key labels), edit each prompt (textareas with
     "reset to default"), toggle previews, image-detail select.
  2. **Canvas** (center): the live matte over a checker; layer toggles
     (RGBA / alpha / checker / blue / fit-error); zoom/pan; before/after.
  3. **Inspector** (right): **research mode** — timeline of emitted events;
     per-stage cards showing the EXACT prompt sent, the model, raw tool
     arguments (classification JSON), estimated backgrounds (4 swatches +
     hex), residual stats, the 4 recolor variants as thumbnails, timing.
- **Run controls**: Run / step-through (run one stage at a time, driven by the
  event pipeline) / cancel; cost hint (call count).
- **Gallery**: past runs from IndexedDB; re-open, compare, download (RGBA/alpha/
  previews), export a run JSON (manifest parity with Python `batch.py`).
- **About / research page**: explains the triangulation-matting method, the
  4-background solve, the two-branch logic — the "expose it as AI research" goal.

State: React context + a small store (Zustand) subscribed to `EventBusPort`;
settings/overrides are serializable and persisted (localStorage) so a
configuration is shareable via URL param (nice-to-have).

### 4.11 `composition/container.ts`
Reads settings + keys, wires: `provider=fake` → testing fakes; else real
`openaiClassifier` + `geminiEditor`, `canvasCodec`, `indexedDbSink`,
`workerSolveClient`, `eventBus`. Produces the `ExtractAlphaUseCase`. Single
wiring point (parity with Python `composition.py`).

---

## 5. File Change Manifest

**New (all under the worktree):** every file in §3.1 tree, plus:
- `index.html`, `vite.config.ts`, `tsconfig*.json`, `tailwind.config.ts`,
  `postcss.config.js`, `components.json` (shadcn), `package.json`,
  `bunfig.toml`, `.eslintrc` (+ import-boundary rule), `playwright.config.ts`,
  `vitest.config.ts`.
- `.github/workflows/pages.yml` (build + deploy to GitHub Pages). **W-3:** the
  workflow must handle **bun's postinstall trust model** — `bun add` blocks
  untrusted postinstall scripts by default (observed locally), which can make CI
  behave differently from local. Pin trusted deps via `bunfig.toml`
  `[install] trustedDependencies` (or an explicit `bun pm trust`) so the Pages
  build installs deterministically.
- `docs/plans/web-typescript-port.md` (this file).
- `README.md` (rewrite for the web app; BYOK + privacy note).
- `public/` assets, favicon.

**Removed in the final cleanup wave:** all Python (`src/phantomatte/**`,
`tests/**` py, `pyproject.toml`, `four_bg_fit.py`, root `models.py`, `batch.py`,
`.python-version`, `REFACTOR_PLAN.md`). History retains them.

---

## 6. Build Order (written, not run, per §0)

### 6.0 Early de-risking waves (Metis-mandated — environment probes + fixture
extraction; these are NOT test runs, so they do not violate §0). Do these FIRST,
before porting a single domain file, because their failure invalidates the plan:

- **W-A — SDK pin + response-shape record (BLOCK-2 already PROVEN; B2 shapes now
  RECORDED):** the browser-bundling risk is **empirically retired** — a probe
  built a Vite page constructing both clients: **clean bundle, no Node-polyfill
  errors** (501 KB raw / 98 KB gzip for the two SDKs). Facts to lock in the
  scaffold, not re-discover:
  - Pin **`openai@7.4.0`** and **`@google/genai@2.16.0`** (majors ahead of the
    Python `>=1.0.0`; JS SDKs version independently — do NOT assume parity, use
    the verified shapes below).
  - `@google/genai@2.16.0` ships a browser-first **web build**
    (`dist/web/index.mjs`, no `node:` imports).
  - **Verified JS response shapes (from the installed `.d.ts`, not assumed):**
    - OpenAI Responses: `response.output: ResponseOutputItem[]`; the tool call
      item has `type: 'function_call'`, `name: string`, `arguments: string`
      (JSON), `call_id: string`. Matches the Python parse path — the adapter
      finds `output[].type==='function_call' && name===TOOL_NAME`,
      `JSON.parse(arguments)`. `dangerouslyAllowBrowser: true` is required.
    - Gemini image out: `candidate.content.parts[].inlineData` is a `Blob` with
      `{ data: string /* base64 */, mimeType: string }`. The editor reads the
      first part with `inlineData` → base64 → bytes → RasterImage via codec.
  - Residual W-A action: none beyond pinning + writing these shapes into the
    contract-test expectations. (The wave is now a record step, not a probe.)
- **W-B — Golden fixture extraction (BLOCK-3). RUN LOCATION IS MANDATORY (B1):**
  the export script runs in the **master Python worktree**
  (`/var/html/personal/predominant_recolor_project`, which has the working
  numpy/PIL venv) — **NOT** the web worktree (no Python env there). It feeds
  known input bands (small synth + one real 4-variant set) through Python
  `compositing.solve` and writes JSON. **Copy** the JSON into the web worktree at
  `fixtures/solve/*.json` (input bands + expected rgba8/alpha8/residual/
  estimated_backgrounds) and commit it there. This MUST happen before any Python
  removal (§11). These fixtures are the AUTHORITATIVE ORACLE for §7.1; without
  them the TS numerics have nothing correct to compare against and the ORACLE
  test silently degrades to a no-op.
- **W-C — CORS re-confirm:** already verified (§2) incl. `/v1/responses`
  (`allow-origin: *`); no action unless the live smoke regresses.

### 6.1 Module build order — tests authored beside each module:
1. `domain/color.ts` + `linalg.ts` (+ unit tests)
2. `domain/compositing.ts` (+ unit + numeric-equivalence tests vs W-B fixtures)
3. `domain/prompts.ts` (+ regression tests)
4. `domain/pipeline.ts` (+ truth-table tests)
5. `application/ports.ts` + `settings.ts`
6. `testing/` fakes (+ contract tests they must satisfy)
7. `adapters/outbound/*` (+ contract tests w/ mocked SDK/Canvas)
8. `events/*` + `workers/solve.worker.ts` (+ worker integration test)
9. `application/extractAlphaUseCase.ts` (+ use-case unit + event-emission tests)
10. `composition/container.ts` (+ integration test, fake provider)
11. `ui/**` (+ component + Playwright e2e, mocked providers)
12. CI workflow; final Python removal.

---

## 7. Test Specification (production-grade, all layers)

Runner: **Vitest** (unit/contract/integration/regression) + **Playwright**
(e2e). `@testing-library/react` for components. All provider/network/worker
boundaries mocked in automated tests; one **manual** live smoke uses real keys.

### 7.1 Unit — domain
- `color.test.ts`: srgb↔linear round-trips within 1e-6; hex↔rgb exact; boundary
  values (0, 0.04045 knee, 1).
- `linalg.test.ts`: `pinv12x4` satisfies `A·pinv·A ≈ A`; solves a known
  overdetermined system to the least-squares answer (compare to precomputed).
- `compositing.test.ts`:
  - **ORACLE (BLOCK-3):** for each `fixtures/solve/*.json` extracted from Python
    (W-B), `solve(bands)` matches expected rgba8/alpha8 within a small tolerance
    (≤ 2/255 per channel MAE) and residual/estimated_backgrounds within 1e-3.
    This is the authoritative check that the hand-ported numerics are correct.
  - **RECOVERY**: analytically composite a KNOWN RGBA truth over the 4 targets
    (linear-light) → `solve` recovers alpha within MAE < 0.05 on the interior;
    recovered alpha not flat (std > 0.1). (Port of the Python golden's recovery
    half — the meaningful, float-portable guarantee.)
  - **INVARIANTS**: alpha ∈ [0,255]; RGBA shape; residual ≥ 0; estimated
    backgrounds ≈ injected flats within a few LSB.
  - previews: checker uses 230/185; blue uses [85,135,230]; deterministic.
- `pipeline.test.ts`: full 2×2×2 (design × solid × translucid) × color truth
  table → correct (branch, source, predominantColor, isDesign); Branch B forces
  "branco"/is_design; overrides pin/force correctly.

### 7.2 Regression — frozen prompts
- `prompts.test.ts`: each of the 6 constants byte-exact; `buildRecolorPrompt`
  design-vs-nondesign (design drops predominant color); `buildPreWhitenPrompt`
  skip-translucidness truth (skip iff `!translucid && graphicDesign`).
- **Tool schema regression**: `_TOOL_SCHEMA` deep-equals a checked-in snapshot
  (the OpenAI function contract must not drift).

### 7.3 Contract — outbound adapters (mocked SDK/Canvas, no network)
- `openaiClassifier.contract.test.ts`: stub `responses.create` returning a
  `function_call` with known arguments → `classify` yields the right
  `ColorClassification`; missing function_call → `ClassificationError`; SDK
  throw → wrapped; asserts the request carried `input_image` + tool_choice +
  the strict schema; `dangerouslyAllowBrowser` set.
- `geminiEditor.contract.test.ts`: stub `generateContent` returning an
  `inlineData` image → `recolor`/`preWhiten` return `RasterImage`; correct
  prompt assembled (design drops predominant); no image part → `EditError`; SDK
  throw → wrapped.
- `canvasCodec.contract.test.ts`: decode→encode round-trip preserves dimensions
  and RGBA; RGB vs RGBA handled. (jsdom + canvas mock or headless worker.)
- `sink.contract.test.ts`: `indexedDbSink` + `memorySink` satisfy the same port
  (fake-indexeddb); records json/images retrievable; **quota policy (GAP-3):**
  when run count exceeds the cap, oldest runs are evicted (assert bounded store).
- **Retry/abort (GAP-2, CONTRA-1):** stub the SDK to throw a 429 then succeed ->
  adapter retries with backoff and emits `ProviderRetry`; stub a 400 -> no
  retry, immediate error; an aborted `signal` -> the adapter rejects with an
  abort error (not a wrapped SDK error).
- **Fakes honor contracts**: `DeterministicEditor`/`ScriptedClassifier` pass the
  same contract suites as the real adapters (parity).

### 7.4 Worker integration
- `solveWorker.test.ts`: post bands → receive `SolveOutput` equal (within
  tolerance) to calling `domain.solve` directly; progress events monotonic
  0→1; transferables don't corrupt data.

### 7.5 Use-case unit + event emission
- `extractAlphaUseCase.test.ts` (fakes, `memorySink`, in-memory bus):
  - truth table: Branch A vs B call the right ports (pre_whiten iff B; 4 recolor
    calls; effective color/is_design correct).
  - **event sequence** asserted: `PipelineStarted … ClassificationCompleted …
    BranchSelected … [PreWhiten*] … RecolorStarted/Completed×4 … SolveStarted …
    SolveCompleted … PreviewRendered* … PipelineCompleted`.
  - overrides: pinned classification SKIPS the classifier port; forceBranch
    honored; edited color targets flow into recolor calls; disabled previews not
    emitted.
  - failure: a port throw → `PipelineFailed{stage}` emitted, no raw throw.
  - **cancellation (CONTRA-1/GAP-1):** aborting mid-run (e.g. during recolor #2)
    emits `PipelineCancelled{stage}` — NOT `PipelineFailed` — and stops further
    port calls (assert no recolor #3).
  - **retry surfacing (GAP-2):** a stubbed 429-then-ok on pre_whiten emits
    `ProviderRetry` and still completes.
  - recovered alpha ≈ known truth (round-trip invariant via DeterministicEditor).

### 7.6 Integration — composition
- `container.test.ts`: `provider=fake` wires a working use case end-to-end
  (bytes in → ExtractionResult out) with no network; real-provider wiring
  constructs without throwing (keys required error path tested).

### 7.7 Component — UI (Testing Library, mocked bus/use case)
- Keys dialog: persists to localStorage; masked; clear works; blocks run w/o
  keys.
- Flow-builder: toggling a classifier switch / forcing a branch / editing a hex
  / editing a prompt updates settings state; "reset to default" restores frozen
  prompt.
- Inspector: renders events into the timeline; shows prompt + raw args + bg
  swatches when events arrive.
- Canvas: layer toggles switch the displayed image; download triggers a Blob.

### 7.8 E2E — Playwright (mocked providers via route interception)
- Intercept `api.openai.com` and `generativelanguage.googleapis.com` with
  canned responses (a classification + 5 images). Full flow: enter fake keys →
  drop an image → Run → assert the matte renders, the 4 variants + estimated
  backgrounds appear in the inspector, previews toggle, a download yields a PNG.
- Branch A path (design+non-solid canned classification) → no pre-whiten call
  made (assert route not hit).
- Step-through mode advances one stage per click (event-driven).
- **Cancel (CONTRA-1):** start a run with a slow-mocked recolor, click Cancel →
  UI shows cancelled, no further provider routes hit, no error toast.
- Persistence: reload → keys remembered, last run in gallery.
- **Built-bundle base-path load (VERIFY-1):** run Playwright against the ACTUAL
  `vite build` output served under the configured Pages `base` (not the dev
  server); assert the app mounts and assets 200 (guards the classic Pages
  blank-page/404-asset failure).

### 7.9 Architecture / boundary regression
- `boundaries.test.ts` (or eslint `import/no-restricted-paths` as a failing
  lint): assert **no** `fetch`, `window`, `document`, `openai`, `@google/genai`
  import appears under `domain/`; `domain` imports only `domain`. This guards
  the hexagon.
- `typecheck`: `tsc --noEmit` clean; `bun run lint` clean.

---

## 8. Verification Commands (run ONLY in the loop phase §0.2)

```
bun install
bun run typecheck          # tsc --noEmit
bun run lint               # eslint incl. import-boundary rule
bun test                   # vitest: unit/contract/integration/regression
bun run test:e2e           # playwright, mocked providers
bun run build              # vite production build (must succeed for Pages)
# manual live smoke (spend): real keys in the running app -> one real matte
```
No hook bypass, no CI-skip markers.

---

## 9. Completion Criteria (correctness gates — code, not model quality)

The build is "done" when:
1. `typecheck` + `lint` (incl. §7.9 boundary rule) clean.
2. `bun test` fully green (unit/contract/integration/regression/worker/use-case).
3. `bun run test:e2e` green (mocked-provider full flow, both branches).
4. `bun run build` produces a static bundle that **loads under the configured
   Pages `base`**, asserted by the automated built-bundle Playwright check
   (§7.8 VERIFY-1) — not a human eyeball.
5. **Manual live smoke (§9.5)**: with real BYOK keys, a real image produces a
   matte in the browser (proves CORS on all endpoints incl. `/v1/responses` +
   both real SDKs + worker + solve end-to-end). Human check (needs spend + keys).
6. Domain purity holds (§7.9) — the hexagon is intact.
7. Early de-risking waves (§6.0) done: SDK browser-bundle probe green (W-A),
   Python golden fixtures extracted + committed (W-B).

No quality thresholds on matte aesthetics (that's model-dependent) — the goal is
a faithful, correct port with the full research UX.

---

## 10. Risks & Mitigations

| Risk | Mitigation | Surfaced by |
|---|---|---|
| CORS blocks an endpoint variant | verified chat/images/gemini **AND `/v1/responses`** (§2); live smoke re-confirms | §2, §9.5 |
| numpy→JS float drift; hand-ported numerics wrong | **golden fixtures from Python (W-B)** as oracle + tolerance + invariants (§7.1) | §6.0 W-B, compositing tests |
| Per-pixel solve too slow / freezes UI | Web Worker + transferables; progress events; WebGL later | §7.4, live smoke |
| SDKs won't bundle for browser (Node polyfills) | **PROVEN FALSE by probe** — both bundle clean (@google/genai has a web build); pinned `openai@7.4.0` / `@google/genai@2.16.0` | §6.0 W-A (done) |
| JS-SDK response shapes differ from Python assumption (B2) | **shapes VERIFIED from installed .d.ts** (§6.0 W-A) — OpenAI `output[].type==='function_call'/arguments`, Gemini `inlineData{data,mimeType}`; contract tests assert them | §6.0 W-A, §7.3 |
| **W-B fixture export run from wrong (Python-less) worktree → oracle no-ops (B1)** | W-B MANDATES running in the master Python worktree, copy JSON to web, before Python removal | §6.0 W-B |
| **Landing-page bundle too heavy for a public showcase (W-2)** | bundle-size budget; lazy dynamic-`import()` the SDK adapters only at run start | §4.7 |
| **bun postinstall trust differs in CI (W-3)** | `bunfig.toml` trustedDependencies; deterministic Pages install | §5 |
| OpenAI Responses `function_call` shape drift | contract test + tool-schema snapshot regression | §7.2, §7.3 |
| **Rate limits on 5-call Branch B (429)** | bounded backoff + `ProviderRetry`; retryBudget setting; honour Retry-After | §3.3, §7.3, §7.5 |
| **Cancellation mid-async-pipeline** | AbortSignal through ports + `PipelineCancelled` event | §4.5, §7.5, §7.8 |
| **IndexedDB quota / unbounded growth** | capped ring of runs (evict oldest) | §3.4, §7.3 |
| Key leakage expectations | localStorage (not cookies); explicit BYOK/privacy copy; keys only to 2 vendors | UI + §1 invariant |
| GitHub Pages base-path breaks assets | vite `base` + **automated built-bundle load check (VERIFY-1)** | §7.8, §9.4 |
| Domain accidentally imports DOM/SDK | eslint boundary rule as a hard lint failure | §7.9 |
| Node-graph UI over-runs the build | named fallback to stepper/accordion (§3.5) | §3.5 |

---

## 11. Definition of Done

- Every §5 file created; every §7 test written (§0: none executed during build).
- Verification loop (§0.2) exited: §9 gates 1–4 + 6 green; §9.5 live smoke done.
- App is frontend-only, BYOK, calls only OpenAI + Gemini; keys in localStorage,
  images in IndexedDB; solve in a Web Worker.
- Full research-mode flow-builder UX (all of §4.10) present.
- Hexagonal + event-driven architecture intact (boundary lint green).
- GitHub Pages workflow builds + deploys `feat/web-typescript`.
- Python removed from the tree (history retains it); README rewritten.
- Branch **not** merged to master (awaits human review).
```
