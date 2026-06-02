# Changelog

## 0.2.0 — Hexagonal architecture + library API

Refactored into a Ports & Adapters (hexagonal) architecture: a pure `domain`
core (numpy compositing solve, no IO/SDK imports) and an `application` use case
talk only to ports; concrete OpenAI/Gemini/Pillow adapters are wired at a single
composition root. The CLI and the library facade are two driving adapters over
the same core.

### Added
- **Library API** — `BackgroundRemover` (`create` / `from_env` / `from_components`),
  module-level `remove_background(bytes, ...)`. `bytes in → RGBA out`, no `.env`
  required, no forced disk artifacts. Public surface: `BackgroundRemover`,
  `remove_background`, `RasterImage`, `ExtractionResult`, `ColorClassification`,
  `ColorTarget`, `PipelineSettings`, `errors`.
- **Single-image CLI** — `phantomatte run <file>` writes `<stem>_rgba.png` by
  default; `--alpha` / `--previews` / `--manifest` opt into extras. Refuses to
  overwrite the input.
- Ports (`ColorClassifier`, `ImageEditor`, `ImageCodec`, `ArtifactSink`, `Clock`,
  `Id`), `PillowCodec`, shipped deterministic fakes (`PHANTOMATTE_PROVIDER=fake`),
  `FilesystemArtifactSink` / `NoopSink`, `python -m phantomatte`.
- Test pyramid: unit / contract / integration / e2e / regression, including a
  byte-exact algorithm golden, frozen prompt+tool-schema constants, the branching
  truth table, public-API and manifest-schema guards.
- CI workflow + gates: ruff, mypy (core), two-pass coverage (core ≥ 90,
  overall ≥ 75).

### Changed
- `phantomatte run` now auto-detects file (single-image) vs directory (batch).
  Bare `run` still defaults to `INPUT_DIR` — **batch behaviour is unchanged**.
- `[project.scripts]` entry point → `phantomatte.adapters.inbound.cli:main`.
- Config split into pure `PipelineSettings` + `Secrets` + `config/env.py` reader.
- Editor verb `edit` renamed to `recolor`; prompts consolidated in
  `adapters/outbound/prompts.py` (values byte-for-byte unchanged).

### Removed
- Legacy `cli.py`, `pipeline.py` (`RecolorExtractionPipeline`), `gemini_edit.py`,
  `openai_color.py`, `utils.py`, and `AppConfig`/`load_config`, all superseded by
  the new architecture.

### Fixed
- Gemini adapter handles the real `google-genai` `types.Image` wrapper (not just
  PIL images) — surfaced by the live end-to-end acceptance run.

## 0.1.0
- Initial release: 4-background compositing alpha extraction (OpenAI classify →
  Gemini recolor → numpy pseudo-inverse solve), batch CLI.
