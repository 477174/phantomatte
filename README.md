<p align="center">
  <img src="phantomatte_logo.webp" alt="phantomatte logo" width="80%">
</p>

# phantomatte

True translucent alpha extraction — physics, not guessing.

## What makes this different

Most background removal tools use segmentation AI to classify pixels as foreground or background — a binary decision that destroys translucency. phantomatte instead solves the compositing equation (`observed = foreground * alpha + background * (1 - alpha)`) in reverse, recovering true per-pixel alpha and foreground color through linear algebra. All heavy computation is offloaded to cloud APIs (OpenAI for color detection, Gemini for image editing); locally the tool performs only a 12x4 pseudo-inverse solve per pixel — trivial NumPy. The result: no PyTorch, no TensorFlow, no GPU, no model weights. The entire dependency footprint is openai, google-genai, Pillow, numpy, and python-dotenv.

## How it works

The pipeline has four stages, with a conditional branch after classification:

1. **Classify the image.** The input image is sent to OpenAI via the Responses API with a forced tool call (`submit_predominant_color`). The model returns four values: `color_name` (the dominant background hue in plain English), `is_graphic_design` (whether the image is a flat graphic, logo, or illustration), `is_background_a_solid_color` (whether the background is a uniform flat color), and `has_translucid_object` (whether any foreground element is translucent or semi-transparent). These flags govern which processing path the image takes.

2. **Branch: pre-whiten or pass through.**
   - **Graphic design with a non-solid background** — the image passes directly to recoloring using the detected `color_name` as the target to replace.
   - **Everything else** (photographs, designs with solid backgrounds, etc.) — Gemini is first called to remove the background entirely, producing a transparent PNG on a checkerboard canvas. This *pre-whitening* step eliminates any uncertainty about what the background color actually is before the compositing solve. If `has_translucid_object` is true, the pre-whiten prompt is augmented to preserve translucency and realistic lighting.

3. **Recolor the background to 4 known colors.** The image from step 2 — original or pre-whitened — is sent to Gemini four times, replacing the background with light gray `#d8d8d8`, dark gray `#2A2A2A`, green `#00b45a`, and pink `#f26fb0`. Pre-whitened images use a direct background-fill prompt; original images use a color-swap prompt keyed to the detected `color_name`. Either way, this produces four variants of the same image differing only in background color.

4. **Solve the compositing equation.** Each pixel now has 4 observed RGB values over 4 known backgrounds — 12 equations for 4 unknowns (foreground R, G, B, and alpha). A least-squares pseudo-inverse (`np.linalg.pinv`) gives the optimal solution. The fit also produces sRGB-correct conversions via linearization and a residual error map showing where the solve is least reliable.

## Why 4 backgrounds?

### The empirical intuition

How do you prove part of an object is translucent? You change what's behind it. Hold a wine glass against a white wall, then against a dark wall — the translucent regions shift in appearance while opaque regions stay the same. Pixels that change between backgrounds are translucent. The compositing equation quantifies exactly how much.

### First attempt: 2 grays

Start with light gray (`#d8d8d8`) and dark gray (`#2A2A2A`). The brightness difference between the two observations reveals the alpha value. With 2 backgrounds and 3 color channels you get 6 equations for 4 unknowns (foreground R, G, B + alpha). Technically overdetermined. Seems sufficient.

### The gap

Both grays are achromatic — their R, G, and B components are equal. They vary in luminance only. This creates a degeneracy for colored translucent objects. Consider: "50% transparent red over gray" can look identical to "opaque dark pink over gray" when the only variation between observations is gray brightness. The color channels carry redundant information. You can estimate alpha, but you cannot disambiguate the foreground's actual color from its transparency level.

### The fix: 2 chromatic complements at matched luminance

Add green (`#00b45a`, luminance ~0.53) and pink (`#f26fb0`, luminance ~0.56). Two design choices govern the pairing:

- **Nearly identical luminance by design.** The grays already span the luminance axis. Green and pink deliberately avoid duplicating that information and instead target the chrominance gap specifically.
- **Roughly complementary hue.** Green is high-G / low-R / low-B. Pink is high-R / medium-B / low-G. Between them, all three color channels receive independent variation across the four backgrounds.

Now: 4 backgrounds x 3 channels = 12 equations for 4 unknowns. The system is overdetermined and well-conditioned. The pseudo-inverse gives a robust least-squares solution.

### The 2+2 summary

- 2 achromatic backgrounds (grays): span the luminance axis, primarily constraining alpha.
- 2 chromatic backgrounds (green + pink): span the chrominance axes, disambiguating colored translucency from opacity.
- Together: full color-space coverage produces a well-conditioned matrix and a stable per-pixel solution.

## vs Traditional Approaches

| Aspect | Segmentation AI (remove.bg, rembg) | Chroma Key | phantomatte |
|---|---|---|---|
| Translucent objects (glass, smoke, sheer fabric) | Binary mask — translucency lost | Partial, with heavy manual tuning | True per-pixel alpha via linear algebra |
| Forbidden colors | None | Green/blue cannot appear in foreground | None |
| Color spill | N/A (no background model) | Requires despill pass | No spill — foreground color solved directly |
| Soft shadows | Usually clipped or lost | Usually clipped | Preserved as partial alpha |
| Local compute required | GPU inference or large CPU model | Minimal | Minimal (NumPy pseudo-inverse only) |
| GPU required | Typically yes | No | No |
| Dependency weight | PyTorch + model weights (GBs) | FFmpeg or similar | openai, google-genai, Pillow, numpy (~MBs) |

## Setup

```bash
uv sync
cp .env.example .env
# Edit .env with your API keys
```

Required environment variables:

- `OPENAI_API_KEY` — OpenAI API key
- `GEMINI_API_KEY` — Google Gemini API key

Suggested models:

- `OPENAI_MODEL_COLOR=gpt-5-nano`
- `GEMINI_MODEL_IMAGE_EDIT=gemini-3.1-flash-image-preview`

## Usage (CLI)

The `run` command auto-detects whether its argument is a **file** (single-image
mode) or a **directory** (batch mode). With no argument it falls back to
`INPUT_DIR` — so the original batch invocation is unchanged.

**Single image** — writes `<stem>_rgba.png` next to the input by default:

```bash
uv run phantomatte run path/to/photo.jpg
uv run phantomatte run path/to/photo.jpg -o out.png
uv run phantomatte run path/to/photo.jpg --alpha --previews --manifest
```

Single-image flags are opt-in: `--alpha` (grayscale matte), `--previews`
(checker/blue/fit-error), `--manifest` (JSON). The tool refuses to overwrite the
input file.

**Batch** — process a folder (default `input_images/`):

```bash
uv run phantomatte run                              # uses INPUT_DIR
uv run phantomatte run input_images --limit 5
```

## Usage (library)

phantomatte is also a reusable background-remover library — `bytes in → RGBA
out`, no `.env` required:

```python
from phantomatte import BackgroundRemover

remover = BackgroundRemover.create(
    openai_api_key="...", gemini_api_key="..."
)
result = remover.remove_background_file("wine_glass.jpg")
remover.save(result, "wine_glass.png")          # RGBA with true translucency

# or stay fully in memory:
rgba = result.rgba.pixels                        # numpy (H, W, 4) uint8
alpha = result.alpha.pixels                      # numpy (H, W) uint8
```

Construct from environment instead of explicit keys with
`BackgroundRemover.from_env()`. The public surface is `BackgroundRemover`,
`remove_background`, `RasterImage`, `ExtractionResult`, `ColorClassification`,
`ColorTarget`, `PipelineSettings`, and `errors`.

### Architecture

The codebase follows a hexagonal (ports & adapters) layout: a pure
`domain` core (the numpy compositing solve — no IO/SDK imports) and an
`application` use case talk only to ports; concrete OpenAI/Gemini/Pillow
adapters are wired at a single composition root. The CLI and the library facade
are two driving adapters over the same core.

## Outputs

**Batch mode** — for each input image `<stem>.ext`:

| File | Description |
|---|---|
| `output_images/final_rgba/<stem>.png` | Extracted foreground with alpha channel (RGBA) |
| `output_images/alpha_mattes/<stem>.png` | Grayscale alpha matte |
| `output_images/previews/<stem>__checker.png` | Foreground composited over checkerboard |
| `output_images/previews/<stem>__blue.png` | Foreground composited over blue background |
| `output_images/previews/<stem>__fit_error.png` | Residual error heatmap from the least-squares fit |

**Single-image mode** uses single-underscore names next to the output
(`<stem>_rgba.png`, `<stem>_alpha.png`, `<stem>_checker.png`, etc.).

## Limitations

Output quality depends on Gemini producing geometrically identical recolored images. Pre-whitening introduces an additional failure mode: if Gemini's background removal in step 2 clips translucent edges, creates halos, or alters lighting, that error propagates into all four recolored variants and degrades the compositing solve. If Gemini alters shadows, lighting, or geometry between the four background variants, the linear algebra fit degrades — the compositing equation assumes the foreground is constant across all observations. The fit error map (`__fit_error.png`) visualizes where this assumption breaks down.

## License

MIT
