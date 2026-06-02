# phantomatte — Hexagonal Refactor Plan (Production-Ready, TDD-Driven)

> Goal: refactor the current layered/coupled codebase into a **Ports & Adapters
> (hexagonal)** architecture that exposes **two driving adapters** sharing one
> pure core:
> 1. a **CLI** that accepts a single image path (and keeps batch/folder mode), and
> 2. a **reusable library** (`BackgroundRemover`) anyone can `pip install` and call
>    with `bytes in → RGBA out`, no `.env` and no forced disk artifacts.
>
> Method: strict **TDD (red → green → refactor)** at every step, layered test
> pyramid (unit → contract → integration → e2e), pinned **regression** tests for
> the algorithm and prompts, and explicit **edge-case/gap hardening**.
>
> Reviewed by `metis` (2026-06-02). Decisions locked from that review:
> 1. **CLI:** single unified `run <path-or-dir>` that auto-detects file vs folder
>    — `run <dir>` keeps today's batch behavior (no break), `run <file>` is the
>    new single-image mode.
> 2. **Single-image output contract:** emits the **RGBA PNG by default**; `--alpha`
>    and `--previews` flags opt into the extra artifacts; `--manifest` opts into JSON.
> 3. **"Done" requires a real live end-to-end run** on a real image (manual
>    acceptance step, §6/§9), because the offline fake-provider suite validates the
>    math against itself, not real provider output.
> 4. **Scope-gated:** retry/backoff, secret redaction, `py.typed`+wheel-import CI,
>    the deprecation shim, and `mypy --strict` on numpy are **deferred to a later,
>    non-gating harden phase (Phase J)** — they do NOT gate the refactor.

---

## 0. Guiding principles

- **The domain core never imports** `openai`, `google.genai`, `PIL`, `argparse`,
  `dotenv`, or `os`. It depends only on `numpy` and stdlib `typing`.
- **Dependencies point inward.** Adapters depend on ports; ports are owned by the
  core. The composition root is the *only* place that knows concrete adapters.
- **One image in → one result out** is the core contract. Batch processing,
  run-ids, manifests, and folder layout are a *driving adapter* concern, not core.
- **No behavior change without a failing test first.** Every change starts red.
- **Characterization before refactor.** We freeze current observable behavior with
  regression tests *before* moving code, so the refactor is provably behavior-
  preserving where intended.
- **Definition of Done is enforced by CI**, not by reviewer memory (see §9).

---

## 1. Target architecture

```
src/phantomatte/
  domain/
    __init__.py
    models.py          # RasterImage, ColorClassification, ColorTarget, ExtractionResult, SolveOutput (pure arrays)
                       # NOTE: legacy path-based FitOutputs stays in the PIL shim layer, NOT the domain
    compositing.py     # PURE numpy: solve()->SolveOutput, srgb<->linear, border_mask, previews (array-only)
    errors.py          # PhantomatteError + ClassificationError, EditError, FitError, CodecError
  application/
    __init__.py
    ports.py           # Protocols: ColorClassifierPort, ImageEditorPort, ImageCodecPort, ArtifactSinkPort, ClockPort, IdPort
    settings.py        # PipelineSettings (pure VO: color_targets, preview flags, prompts ref)
    use_cases.py       # ExtractAlphaUseCase.execute(RasterImage) -> ExtractionResult
  adapters/
    inbound/
      cli.py           # unified `run <path>`: file=single-image (NEW), dir=batch (legacy)
      api.py           # BackgroundRemover facade (the library interface)
    outbound/
      openai_classifier.py   # ColorClassifierPort  (openai SDK)
      gemini_editor.py       # ImageEditorPort       (google.genai SDK + prompts)
      pillow_codec.py        # ImageCodecPort        (PIL encode/decode)
      filesystem_sink.py     # ArtifactSinkPort      (json/manifests/debug PNGs)
      noop_sink.py           # ArtifactSinkPort      (null object for library use)
  config/
    env.py             # load_settings_from_env() -> (PipelineSettings, Secrets)
  testing/             # SHIPPED fakes (importable by composition under PHANTOMATTE_PROVIDER=fake)
    __init__.py        # DeterministicEditor, ScriptedClassifier, FakeClassifier, FakeSink
  composition.py       # build_remover(settings, secrets) -> BackgroundRemover; honors PHANTOMATTE_PROVIDER
  batch.py             # BatchRunner: folder walk, run-id, per-image manifest (uses use case + fs sink)
  __main__.py          # `python -m phantomatte` -> adapters.inbound.cli:main
  __init__.py          # public API exports: BackgroundRemover, remove_background, RasterImage, ExtractionResult, errors
run.py                 # thin shim -> phantomatte.adapters.inbound.cli:main

tests/
  unit/                # pure, fast, no IO, no SDK
  contract/            # every adapter must satisfy its port's contract suite
  integration/         # use case + real adapters wired with fakes/local fakes
  e2e/                 # CLI subprocess + library facade, real wiring, fake providers
  regression/          # frozen algorithm numerics + prompt/string constants
  fixtures/            # golden images, recorded provider payloads
  conftest.py
```

### Ports (interfaces owned by the core)

```python
# application/ports.py
from typing import Protocol
from ..domain.models import RasterImage, ColorClassification, ColorTarget

class ColorClassifierPort(Protocol):
    def classify(self, image: RasterImage) -> ColorClassification: ...

class ImageEditorPort(Protocol):
    # NOTE: pre_whiten is kept as-is; the current `edit` method is RENAMED to
    # `recolor` (not "mirrored") — partly to avoid colliding with the facade's
    # BackgroundRemover.remove_background(bytes), which means "run the WHOLE
    # pipeline". These are single Gemini calls.
    def pre_whiten(self, image: RasterImage, *, has_translucid_object: bool,
                   is_graphic_design: bool) -> RasterImage: ...
    def recolor(self, image: RasterImage, *, predominant_color: str,
                target: ColorTarget, is_design: bool) -> RasterImage: ...
        # CONTRACT NOTE (corrected): of the ColorTarget's two fields, only `.hex`
        # reaches the prompt (as current_color); `.key` is a filename tag only.
        # CRUCIALLY, the separate `predominant_color` arg ALSO reaches the prompt
        # in BRANCH 1: PROMPT_TEMPLATE (gemini_edit.py:13-15) is
        # "In this design change the color {predominant_color} to {current_color}."
        # Only DESIGN_PROMPT_TEMPLATE (:17-19, is_design=True) drops predominant_color.
        # The adapter MUST preserve predominant_color in the non-design prompt —
        # do NOT drop it.

class ImageCodecPort(Protocol):
    def decode(self, data: bytes) -> RasterImage: ...
    def encode(self, image: RasterImage, fmt: str = "PNG") -> bytes: ...

class ArtifactSinkPort(Protocol):
    def record_json(self, key: str, payload: dict) -> None: ...
    def record_image(self, key: str, image: RasterImage) -> None: ...

class ClockPort(Protocol):
    def now_utc_stamp(self) -> str: ...

class IdPort(Protocol):
    def new_run_id(self) -> str: ...
```

`ClockPort`/`IdPort` exist so batch run-ids and timestamps are deterministic
under test (no patching `datetime`/`uuid`).

---

## 2. Test strategy (the pyramid)

| Layer | Location | Speed | What it proves | Doubles used |
|---|---|---|---|---|
| **Unit** | `tests/unit` | ms | Pure logic: use-case branching, settings VO, domain math edges | In-memory fakes implementing ports |
| **Contract** | `tests/contract` | ms–s | Each adapter honors its port (shape, errors, idempotence) | Recorded SDK payloads / stub SDK clients |
| **Regression** | `tests/regression` | ms | Frozen numerics + exact prompt/string constants | Golden fixtures |
| **Integration** | `tests/integration` | s | Use case + several real adapters wired together | Fake providers (deterministic editors/classifiers) |
| **E2E** | `tests/e2e` | s | CLI subprocess + library facade end-to-end | Fake providers via env/injection |

Coverage gate raised from current `fail_under = 60` to **`fail_under = 90`** for
`domain` + `application` (the core), `>= 75` overall (adapters include thin SDK
glue that's covered by contract tests).

### Test doubles policy
- **Fakes over mocks** for ports (a `FakeImageEditor` that returns deterministic
  recolored arrays beats `MagicMock` — it can't drift from the contract).
- **Mocks only at the SDK boundary** inside outbound-adapter contract tests.
- **No network in any test.** A `pytest` marker `@pytest.mark.live` gates optional
  real-API smoke tests, skipped by default and excluded from CI.

---

## 3. TDD execution — phases as red→green→refactor cycles

Each numbered cycle: **(R)** write failing test, **(G)** minimal code to pass,
**(Re)** refactor with tests green. Steps are ordered to keep the suite green
end-to-end and to allow shipping at any phase boundary.

### Phase A — Safety net (characterize current behavior) — *no production code change*

> Before moving a single line, freeze what exists. These tests are the oracle.

- **A1 (R/G):** `tests/regression/test_algorithm_golden.py` — run the *existing*
  `four_bg_fit.fit_from_images` on a committed set of 4 synthetic background
  variants of a known RGBA truth image; assert the produced alpha & RGBA match a
  committed golden (`np.allclose`, atol set from observed noise). This pins the
  math numerically before extraction.
- **A2 (R/G):** `tests/regression/test_prompt_constants.py` — assert exact strings
  of `PROMPT_TEMPLATE`, `DESIGN_PROMPT_TEMPLATE`, `PRE_WHITEN_PROMPT`,
  `TRANSLUCIDNESS_PROMPT`, `DEVELOPER_PROMPT`, `TOOL_NAME`,
  `DEFAULT_COLOR_TARGETS` (value + order), **and the full OpenAI tool schema**
  (`openai_color.py:58-99`): the 8 property names, the `required` list contents
  AND order, and `additionalProperties: False`. (§5.2 requires freezing the
  schema; A2 is where it happens.) *(Partly exists in current
  `test_regression.py`; consolidate + extend.)*
- **A3 (R/G):** `tests/regression/test_branching_truth_table.py` — characterization
  of the branch logic. **The real control flow is a SINGLE 2-way branch** gated
  only on `is_graphic_design and not is_background_a_solid_color`:
  - **Branch 1** (design + non-solid bg): no pre-whiten; `is_design=False`;
    `effective_color = color_result.color_name` — a **variable**, so the table
    MUST be parametrized over `color_name`, not a constant tuple.
  - **Branch 2** (everything else): pre-whiten; `is_design=True`;
    `effective_color = "branco"`. `has_translucid_object` does **not** pick the
    branch — it only mutates the prompt *inside* branch 2
    (`skip_translucidness = not has_translucid_object and is_graphic_design`).
  Parametrize over the boolean cube of the 3 flags × a couple of `color_name`
  values → assert `(effective_color, is_design, pre_whiten?)`.
  **Prompt assertion is split by layer (resolves M1):** in pipeline.py the
  pre-whiten `effective_prompt` (lines 93-94) is a manifest-only redundant local
  — the prompt actually sent is rebuilt *inside* `gemini_edit.pre_whiten`
  (lines 100-101). After D3 the use case has no assembled prompt to assert.
  Therefore:
  - **A3 (legacy layer)** may still assert the manifest `effective_prompt` string
    against today's `pipeline`.
  - **F1 (use-case layer)** asserts only the *call arguments* to the editor port
    (`has_translucid_object`, `is_graphic_design` into `pre_whiten`; `target`,
    `predominant_color`, `is_design` into `recolor`) — NOT an assembled prompt.
  - **Exact prompt strings** are asserted at the **editor contract layer**
    (Phase D / §4 "Editor adapter"), where prompt assembly now lives.
  So F3 "A3 ≡ F1" means equivalence of `(effective_color, is_design, pre_whiten?)`
  and the editor call args — NOT the prompt tuple element.
  **Manifest `pre_whitening.prompt` decision:** rather than re-duplicate prompt
  logic in the use case (the coupling the refactor removes), the editor port's
  `pre_whiten`/`recolor` RETURN the assembled prompt (e.g. a small result VO or
  via the `ArtifactSink`), and `BatchRunner` records it into the manifest. The
  use case never re-derives prompt text.
- **A4 (G):** Pin dependency versions in `uv.lock`; record `python --version`.
  Snapshot current `pytest` green as the baseline commit.

**Exit A:** full existing suite + new characterization green on an untouched
codebase. Tag `pre-refactor-baseline`.

### Phase B — Extract the pure domain (`compositing.py`)

- **B1 (R):** `tests/unit/domain/test_compositing.py::test_solve_recovers_alpha`
  — call a *not-yet-existing* `domain.compositing.solve(stack, settings)` taking
  an `(K,H,W,3)` uint8 ndarray, returns a **new pure `SolveOutput` VO** in
  `domain/models.py` with **array** fields: `rgba8: np.ndarray`,
  `alpha: np.ndarray`, `residual: np.ndarray`, `estimated_backgrounds: dict`.
  **DECISION (corrects my earlier N3, which wrongly assumed `FitOutputs` held
  arrays):** the real `FitOutputs` (`models.py:37-54`) is **path-based**
  (`rgba_path, alpha_path, checker_preview_path, blue_preview_path,
  fit_error_map_path, estimated_backgrounds`) and stays that way — a domain type
  must not carry `Path`/IO. So we introduce a SEPARATE `SolveOutput` (pure,
  arrays) for the domain; the PIL shim (`fit_from_images`) consumes `SolveOutput`,
  writes files, and returns the unchanged `FitOutputs` (keeping B3 byte-exact and
  `test_edge_cases.py:51`'s `FitOutputs(rgba_path=...)` construction valid).
  Fails (ImportError).
- **B2 (G):** Move pure math out of `four_bg_fit.py` into `domain/compositing.py`:
  `srgb_to_linear`, `linear_to_srgb`, `border_mask`, `make_checkerboard`,
  `composite_rgba_over_bg`, and the pinv solve — **operating on arrays only**.
  No `Image.open`/`save`, no `Path`.
- **B3 (Re):** Re-implement `four_bg_fit.fit_from_images` as a thin shim that
  loads via PIL → calls `domain.compositing.solve` → writes via PIL.
  **Equivalence gate (resolves the A1/B3 contradiction):** the merge gate is
  `np.array_equal` on the **output PNG bytes** before vs after extraction. This
  is achievable byte-exact because the shim runs the *identical* float ops in the
  *identical* order — pure code motion, no re-association. `np.allclose(atol=...)`
  is used ONLY in A1's analytic golden (where rounding of synthesized inputs is
  expected), NOT here.
- **B4 (R/G):** Add domain edge-case units (see §4). **These are explicitly NEW
  specifications, NOT characterization** — today `border_mask` on a 1×1 image
  yields empty slices → `np.median([])` → `RuntimeWarning` + NaN (undefined
  behavior). B4 *defines* the desired behavior (typed `FitError` or sanitized
  output) and is allowed to differ from legacy. The A1 golden covers only
  normal-size inputs, so it does not conflict.

**Exit B:** algorithm is pure; golden byte-equal; new edge-case specs green.

### Phase C — `RasterImage` + `ImageCodecPort` (PillowCodec)

- **C1 (R):** `tests/contract/test_image_codec_contract.py` — a reusable contract
  suite parametrized over any `ImageCodecPort`: `encode(decode(x)) ≈ x` for PNG;
  decode rejects garbage with `CodecError`; RGB and RGBA round-trip; size
  preserved. Fails (no PillowCodec).
- **C2 (G):** Implement `domain/models.RasterImage` and
  `adapters/outbound/pillow_codec.PillowCodec`.
- **C3 (Re):** `domain.compositing.solve` already array-native; add
  `from_raster`/`to_raster` helpers so the use case speaks `RasterImage`.

### Phase D — Ports for classifier & editor; adapt existing SDK classes

- **D1 (R):** `tests/contract/test_color_classifier_contract.py` and
  `tests/contract/test_image_editor_contract.py` — port contract suites run
  against **both** the real adapter (with a stubbed SDK client) **and** the
  in-memory fakes. Assert: returns the right VO type; raises typed errors
  (`ClassificationError`/`EditError`) on malformed/empty SDK responses; never
  leaks SDK objects or `Path`.
- **D2 (G):** Refactor `OpenAIColorDetector` → `adapters/outbound/openai_classifier.py`
  implementing `ColorClassifierPort.classify(RasterImage) -> ColorClassification`.
  - The JSON dumps move OUT of the adapter into `ArtifactSinkPort` calls made by
    the use case. The adapter becomes pure-network-in/VO-out.
  - SDK client injected (constructor takes a client or a client-factory) so
    contract tests stub it without monkeypatching module globals.
- **D3 (G):** Refactor `GeminiImageEditor` → `adapters/outbound/gemini_editor.py`
  implementing `ImageEditorPort`. Prompts move to a `prompts.py` constants module
  imported by the adapter (regression A2 still guards them).
- **D4 (Re):** Delete the old `image_path/save_dir` signatures; adapters now take
  `RasterImage` and return `RasterImage`/`ColorClassification`. **Test migration
  (required):** the current suite calls `image_editor.edit(...)` and
  `build_prompt(...)` directly (`tests/test_gemini_edit.py`,
  `tests/test_edge_cases.py:98,148,175`, `tests/test_pipeline.py`,
  `tests/test_integration.py`). Enumerate them with `grep -rn "\.edit(\|build_prompt" tests`
  and migrate each to the new `recolor` port / editor-contract layer, or retire
  the now-redundant ones. `edit`/`build_prompt` disappearing must not leave dead
  test references.

### Phase E — `PipelineSettings` + env split

- **E1 (R):** `tests/unit/application/test_settings.py` — `PipelineSettings`
  default color targets == frozen list; preview flags toggle; immutable.
- **E2 (R):** `tests/unit/config/test_env.py` — `load_settings_from_env` raises on
  missing keys, parses booleans/extensions, returns `(PipelineSettings, Secrets)`;
  no network.
- **E3 (G):** Split `AppConfig` → pure `PipelineSettings` (core) + `Secrets`
  (api keys, timeouts) + `config/env.py` reader. Adapters receive keys, not
  `AppConfig`.

### Phase F — The use case (`ExtractAlphaUseCase`)

- **F1 (R):** `tests/unit/application/test_extract_alpha_use_case.py` — drive
  with `FakeClassifier` + `FakeEditor` + `FakeSink`. Re-express the **A3 truth
  table** against the use case: every boolean combination produces the correct
  branch, the correct `predominant_color` ("branco" vs detected), the correct
  `is_design`, exactly **4 `editor.recolor` calls** with the right targets in
  order, and **0-or-1 `editor.pre_whiten` call** (1 in branch 2, 0 in branch 1).
  Fails (no use case).
- **F2 (G):** Implement `ExtractAlphaUseCase.execute(RasterImage) ->
  ExtractionResult` — pure orchestration, no IO. Sink calls are optional
  observability (`record_json("classification", ...)`, etc.).
- **F3 (Re):** Use case calls `domain.compositing.solve`; previews gated by
  settings flags. Confirm A3 characterization ≡ F1 (same expectations, two layers)
  → proves the use case reproduces legacy branching.

### Phase G — Composition root + library facade

- **G1 (R):** `tests/integration/test_remover_facade.py` — `BackgroundRemover`
  built via `build_remover(settings, secrets_with_fake_clients)`; feed PNG bytes →
  get `ExtractionResult` with RGBA of expected shape; `save()` writes a valid PNG;
  in-memory path (`result.rgba.pixels`) is a `(H,W,4)` uint8 ndarray.
- **G2 (G):** Implement `composition.build_remover`, `adapters/inbound/api.BackgroundRemover`
  with `from_env`, `create(openai_api_key=…, gemini_api_key=…, settings=…)`,
  `remove_background(bytes)`, `remove_background_file(path)`, `save(result, path)`.
- **G3 (Re):** `phantomatte/__init__.py` exports the public surface. Add a
  module-level convenience `remove_background(data, *, openai_api_key, gemini_api_key)`.

### Phase H — Inbound CLI (unified `run <path-or-dir>`) and batch runner

**CLI contract (fully specified to avoid guessing) — resolves B1/B2:**
- Signature: `run [path] [-o OUT] [--env-file F] [--input-dir D] [--alpha]
  [--previews] [--manifest] [--limit N]`.
- **`path` is OPTIONAL.** Resolution order: explicit `path` arg → else
  `--input-dir` → else `config.input_dir` (INPUT_DIR env). This preserves today's
  bare `phantomatte run` (no positional, defaults to INPUT_DIR) — **that is the
  real no-break guarantee**; `--env-file` and `--input-dir` are RETAINED.
- Dispatch: resolved target `.is_dir()` → batch; `.is_file()` → single-image;
  missing → exit 2 + stderr.
- **Single-image output filename derivation (resolves B1, data-loss guard):**
  default RGBA path = `<parent>/<stem>_rgba.png` (NEVER `<stem>.png`, so it can
  never equal/clobber a `.png` input). `-o OUT` overrides. **Hard rule:** if the
  resolved output path == the input path, abort with exit 2 before writing.
  `--alpha` → `<stem>_alpha.png`, `--previews` → `<stem>_{checker,blue,fit_error}.png`,
  `--manifest` → `<stem>_manifest.json`.
- **Separator divergence is INTENTIONAL (decision):** single-image artifacts use a
  SINGLE underscore (`_rgba`, `_alpha`, ...); the **batch path keeps the legacy
  DOUBLE underscore** (`__alpha`, `__checker`, `__blue`, `__fit_error` —
  `four_bg_fit.py:126-129`, `pipeline.py:132-134`, README `:107-110`). Do NOT
  unify them: changing batch names would break the manifest-schema regression
  (§5.4) and the README output table.

- **H1 (R):** `tests/e2e/test_cli.py::test_run_single_image` — invoke CLI in a
  subprocess with `PHANTOMATTE_PROVIDER=fake` (see fake-provider seam below), pass
  `run <file>`; assert exit 0, **`<stem>_rgba.png` written by default**, input
  file untouched (byte-identical before/after), and that
  `--alpha`/`--previews`/`--manifest` add exactly those artifacts and nothing more.
  Add `test_run_single_image_refuses_to_clobber_input` (output==input → exit 2).
- **H2 (R):** `test_cli.py::test_run_dir_batch` — `run <dir>` AND bare `run`
  (defaulting to INPUT_DIR) both auto-detect folder mode and still emit
  `run_manifest.json` + per-image `manifest.json` + `output_images/...` layout
  (legacy behavior, **no break**).
- **Fake-provider seam (resolves B3):** the deterministic fakes
  (`DeterministicEditor`, `ScriptedClassifier`, `FakeClassifier`) ship in
  **`src/phantomatte/testing/` (production package, importable)**, NOT under
  `tests/`. `composition.build_remover` consults `PHANTOMATTE_PROVIDER`: `fake`
  → wire the `testing` fakes; unset/`live` → real adapters. Add
  **`src/phantomatte/__main__.py`** so `python -m phantomatte` works (used by the
  e2e subprocess); it just calls `adapters.inbound.cli:main`.
- **H3 (G):** Implement `adapters/inbound/cli.py` per the CLI contract above +
  `batch.BatchRunner` (run-id, slug, per-image manifest, error capture with
  traceback — port the current `_process_single_image` resilience) using the use
  case + `FilesystemArtifactSink` + `ClockPort`/`IdPort`.
- **H4 (Re):** `run.py` becomes a one-line shim. **Update `[project.scripts]`**
  from the current `phantomatte = phantomatte.cli:main` (pyproject.toml:23) to
  `phantomatte = phantomatte.adapters.inbound.cli:main` (this IS a change — N2).

### Phase I — Live acceptance, docs, CI gates (see §4, §8, §9)

- **I1 (manual, REQUIRED for "done"):** run the real pipeline against
  `phantomatte_logo.webp` (or a real input) with live OpenAI + Gemini keys via
  both entry points: `phantomatte run <real_image>` and the library
  `BackgroundRemover.from_env()`. Acceptance = a visually valid RGBA matte is
  produced and the fit-error map is not saturated. Recorded in the PR description.
  This is the gate metis flagged: the offline suite validates the *math*, this
  validates the *product*.
- **I2:** README "Use as a library" + single-image CLI sections; docstrings on the
  public surface; finalize §9 CI gates.

### Phase J — Deferred hardening (NON-gating; do AFTER the refactor lands)

Explicitly out of the refactor's critical path (metis: gold-plating for a
personal tool). Each is its own later PR, none block Phases A–I:
- Retry/backoff with jitter on transient SDK errors.
- `genai.Client` timeout (currently absent — see §8) + parity with OpenAI client.
- Secret redaction in artifacts/manifests.
- `py.typed` marker + built-wheel import smoke in CI.
- `mypy --strict` on `domain`/`application` (numpy `Any`-churn; start non-strict).
- Deprecation shim for `RecolorExtractionPipeline` — only if an external consumer
  is ever identified; otherwise just delete the old path in Phase H.

---

## 4. Gap & edge-case prevention (explicit test backlog)

These become concrete tests in the phases above. Each is a **red-first** item.

### Domain / `compositing.solve`
- Mismatched input sizes across the 4 variants → resize path covered (golden
  with one off-size variant).
- Missing required color key → `FitError` (currently `ValueError`); typed + tested.
- `alpha <= eps` regions → foreground RGB stays 0, no divide-by-zero (assert no
  `RuntimeWarning`, no NaN/inf in output).
- All-transparent and all-opaque inputs → alpha all 0 / all 255.
- 1×1 and 1×N images (border_mask must not produce empty median slices).
- Non-finite SDK output pixels (NaN/inf) → sanitized/clamped before solve.
- Extreme aspect ratios (very wide/tall) → border_mask indices stay valid.

### Codec
- Garbage bytes / truncated PNG → `CodecError` (not raw PIL exception).
- Palette ("P"), grayscale ("L"), CMYK, EXIF-rotated JPEG → normalized to RGB/RGBA.
- Alpha preserved on RGBA decode; added correctly on encode.
- Zero-byte input → `CodecError`.

### Classifier adapter
- SDK returns no function-call item → `ClassificationError` (port-typed).
- Missing/extra boolean fields → defaults applied (preserve current
  `test_edge_cases.py` semantics: missing→False, truthy strings→True).
- `color_name` whitespace/case normalized (`.strip().lower()`).
- SDK timeout/network error → wrapped in `ClassificationError`, original cause
  chained (`raise ... from exc`).

### Editor adapter
- Response has no `inline_data` part → `EditError`.
- Response part not an image → `EditError`.
- Prompt assembly for all branch combinations (translucidness append rules)
  matches A2 regression strings exactly.
- Geometry/size assumption: editor output resized to match if provider returns a
  different size (defensive; logged via sink).

### Use case
- Boolean cube of the 3 flags × ≥2 `color_name` values → correct SINGLE 2-way
  branch (gated on `is_graphic_design and not is_background_a_solid_color`); in
  branch 1 `effective_color` tracks the variable `color_name`. This is the single
  most important behavioral guard.
- Sink is optional: with `NoopSink`, **zero** disk writes (assert via a sink spy
  + a tmpdir that must remain empty).
- Exactly 4 `recolor` calls (targets in `DEFAULT_COLOR_TARGETS` order) + 0-or-1
  `pre_whiten` call.
- Empty `color_name` + non-design → still uses `"branco"` (port from
  `test_edge_cases.py`).

### CLI / batch
- Auto-detect: `run <file>` → single-image; `run <dir>` AND bare `run`
  (defaults to INPUT_DIR) → batch; nonexistent path → exit 2 + stderr (no
  traceback dump).
- Single image: RGBA-only by default at `<stem>_rgba.png`;
  `--alpha`/`--previews`/`--manifest` each add exactly their artifact; `-o`
  override; **output==input path → exit 2 (no clobber)**; input file byte-identical
  after a run.
- `--env-file` / `--input-dir` retained (no break vs today).
- Batch: empty input dir → valid manifest with `image_count: 0`, exit 0.
- Batch: one image fails mid-run → its manifest has `status: error` +
  `traceback`, other images still processed, overall exit 0 (resilience parity
  with today).
- Unsupported extension filtered out.
- `--limit` honored.

### Config / env
- Missing `OPENAI_API_KEY` / `GEMINI_API_KEY` → clear `ValueError` before any
  network.
- Boolean env parsing (`1/true/yes/on`) + extension list parsing.
- Library `create(...)` path requires **no** `.env`.

---

## 5. Regression strategy (lock the irreplaceable)

1. **Numeric golden** (`tests/regression/test_algorithm_golden.py`): committed
   fixtures `tests/fixtures/golden/{truth_rgba.png, var_light_gray.png,
   var_dark_gray.png, var_green.png, var_pink.png, expected_alpha.png,
   expected_rgba.png}`. Generated once by a committed script
   `tests/fixtures/_generate_golden.py` (synthesizes a known foreground over the
   4 backgrounds analytically, so the truth is exact). Tolerance documented
   inline.
2. **Prompt/string constants** (`test_prompt_constants.py`): exact-match every
   prompt + tool schema property names + required list + color targets. These are
   the contract with the LLM providers; silent edits break output quality.
3. **Branching truth table** (`test_branching_truth_table.py`): the behavioral
   spec, asserted both pre-refactor (against `pipeline`) and post-refactor
   (against `ExtractAlphaUseCase`) — identical expectations prove equivalence.
4. **Manifest schema** (`test_manifest_schema.py`): batch manifest keys + nesting
   frozen, so downstream consumers of `run_manifest.json` don't break.
5. **Public API surface** (`test_public_api.py`): `import phantomatte` exposes
   exactly the documented names; guards against accidental breaking changes
   (treated as semver contract).

Run regression in CI on every PR; numeric golden failures block merge.

---

## 6. Integration & E2E detail

### Integration (`tests/integration`)
- **Fake providers live in `src/phantomatte/testing/` (production, importable)** so
  `composition.build_remover` can wire them under `PHANTOMATTE_PROVIDER=fake`
  (they are NOT in `tests/`, which production code cannot import — see B3):
  - `DeterministicEditor`: composites the input over each target color
    analytically (so the downstream solve recovers a known alpha — this makes
    integration tests *also* validate the math end-to-end without real APIs).
    Its `pre_whiten` MUST **preserve the input alpha channel** unchanged.
  - `ScriptedClassifier`: returns a configured `ColorClassification`.
- **N4 guard — non-trivial alpha + correct branch:** the loop-closing fixture MUST
  route through **branch 2** (i.e. classification triggers `pre_whiten`, which for
  `DeterministicEditor` produces a known RGBA truth) AND the truth image must
  carry a **varied, non-1.0 alpha** (gradient + translucent region). Only then can
  the solve recover a known alpha to assert against. In **branch 1** (design +
  non-solid bg) there is no pre-whiten and the recolored source may be RGB-only,
  so the alpha-recovery numerics are undefined — branch-1 integration asserts only
  **call routing** (4 `recolor` calls, 0 `pre_whiten`, right targets), NOT alpha
  numerics.
- Tests: full `BackgroundRemover.remove_background(bytes)` → assert recovered
  alpha matches the analytic truth within tolerance (closes the loop: classify →
  edit → solve).

### E2E (`tests/e2e`)
- CLI invoked via `subprocess.run([sys.executable, "-m", "phantomatte", ...])`
  with `PHANTOMATTE_PROVIDER=fake` so the composition root wires the
  deterministic providers. Validates argument parsing, exit codes, stdout/stderr,
  and real file output — exactly what a user experiences.
- Library E2E: import `phantomatte`, call `BackgroundRemover.create(...)` with the
  fake providers via the same switch, process bytes, assert RGBA.
- **Optional live smoke** (`@pytest.mark.live`, default-skipped): one real OpenAI
  + Gemini call behind env keys, asserting only that a valid RGBA PNG is produced
  (not numeric). Run manually / nightly, never in PR gate.

---

## 7. Migration safety & rollback

- Each phase is a separate commit/PR; suite green at every boundary.
- Phase B uses the **shim** technique so `four_bg_fit.fit_from_images` keeps
  working while internals move — nothing downstream breaks until the use case
  replaces it in Phase F.
- Keep the old `pipeline.RecolorExtractionPipeline` as a deprecated thin wrapper
  delegating to `BatchRunner` for one release, with a `DeprecationWarning`, then
  remove. Protects any external caller during transition.
- Tag `pre-refactor-baseline`; if a phase regresses the golden, revert that PR
  only.

---

## 8. Production-readiness checklist

- **Typed errors**: `PhantomatteError` base; never leak SDK/PIL exceptions across
  the port boundary. `raise ... from exc` everywhere for cause chains.
- **Logging**: structured `logging` (not `print`) in adapters/use case; CLI
  configures handlers, library stays silent by default (NullHandler).
- **Timeouts/retries** *(Phase J, non-gating)*: OpenAI client already passes
  `timeout`; the Gemini `genai.Client(api_key=...)` call site
  (`gemini_edit.py:33`) passes **none**. Note: the *setting*
  `AppConfig.gemini_timeout_seconds` **already exists but is dead/unwired**
  (`config.py:19`, populated `config.py:75`). So Phase J only needs to **thread
  the existing setting into the client** (+ bounded retry/backoff on transient
  errors, tested via a stubbed client that raises then succeeds) — it does NOT
  need to introduce the setting.
- **No secrets in artifacts** *(Phase J)*: manifest never serializes `Secrets`;
  sink redacts API keys.
- **Determinism for tests**: `ClockPort`/`IdPort` injected (gating — needed for
  deterministic batch tests).
- **Type checking** *(start non-strict; `--strict` is Phase J)*: `mypy` on
  `domain` + `application`; relaxed on adapters. Numpy generics produce `Any`
  churn under `--strict`, so strict is a later, non-gating tightening.
- **Lint/format** *(gating)*: `ruff check` + `ruff format` gate.
- **Packaging** *(Phase J)*: `py.typed` marker + `uv build` importable-wheel smoke
  are deferred. `[project.scripts]` stays unchanged throughout.
- **Docs**: README gains a "Use as a library" section with the `BackgroundRemover`
  examples + a single-image CLI example; docstrings on public API.
- **Backwards compat**: public API surface test (§5.5) acts as semver guard.

---

## 9. CI gates (Definition of Done, enforced)

A PR merges only if (gating set, kept lean per metis):
1. `ruff check` + `ruff format --check` pass.
2. `mypy` (non-strict) on `src/phantomatte/domain src/phantomatte/application` passes.
3. `pytest -m "not live"` green.
4. Coverage: core (`domain`+`application`) `>= 90`, overall `>= 75`. **N1:**
   coverage.py has only a single global `fail_under`; per-package thresholds need
   **two runs** (one `--cov=phantomatte.domain --cov=phantomatte.application
   --cov-fail-under=90`, one whole-package `--cov-fail-under=75`) or a small CI
   script — don't assume one `fail_under` does both.
5. Regression golden + prompt-constant + public-API + manifest-schema tests pass.

**Plus, before declaring the whole refactor "done" (one-time, not per-PR):** the
Phase I1 manual live end-to-end run succeeds on a real image via both entry
points. Deferred (`--strict` mypy, wheel-import smoke, `py.typed`) are Phase J and
do NOT gate.

---

## 10. Phase-by-phase deliverable summary

| Phase | Deliverable | Key tests added | Ships? |
|---|---|---|---|
| A | Characterization safety net | algorithm golden, prompt constants, truth table (vs legacy) | n/a |
| B | `domain/compositing.py` pure | compositing units + golden still green | yes |
| C | `RasterImage` + `PillowCodec` | codec contract suite | yes |
| D | Classifier/editor ports + adapters | classifier & editor contract suites | yes |
| E | `PipelineSettings` + env split | settings + env units | yes |
| F | `ExtractAlphaUseCase` | use-case truth table + sink-optional | yes |
| G | Composition root + `BackgroundRemover` | facade integration | yes |
| H | Unified `run` CLI (auto-detect) + `BatchRunner` | CLI/library e2e, manifest schema | yes |
| I | Live acceptance + docs + CI gates | edge-case backlog (§4), **manual live run**, public-API guard | yes |
| J | Deferred hardening (non-gating) | retry/backoff, secret redaction, py.typed, `--strict` mypy | later |

---

## 11. First concrete actions (start here)

1. Create `tests/unit`, `tests/contract`, `tests/integration`, `tests/e2e`,
   `tests/regression`, `tests/fixtures` packages + move existing tests into the
   matching buckets (no logic change).
2. Write `tests/fixtures/_generate_golden.py` and commit golden fixtures.
3. **A1 red→green**: algorithm golden against current `four_bg_fit`.
4. **A3 red→green**: branching truth table against current `pipeline`.
5. Proceed to Phase B.

> Estimated sequencing: A–B (foundation) first, D–F (the real value: testable
> core + library) next, H (CLI/library UX) last. Every phase leaves `main`
> shippable.
