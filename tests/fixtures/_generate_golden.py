"""Generate deterministic golden fixtures for the 4-background alpha solve.

Run:  uv run python tests/fixtures/_generate_golden.py

Synthesizes a known foreground RGBA truth (with varied, non-trivial alpha),
composites it analytically in LINEAR light over the 4 DEFAULT_COLOR_TARGETS
backgrounds (matching the solver's compositing model), and writes:

  tests/fixtures/golden/truth_rgba.png        # the known foreground truth
  tests/fixtures/golden/var_<key>.png         # 4 observed background variants
  tests/fixtures/golden/expected_rgba.png     # current fit_from_images RGBA output
  tests/fixtures/golden/expected_alpha.png    # current fit_from_images alpha output

The variants are the regression INPUTS; expected_* are the snapshot of the
CURRENT algorithm output and form the A1 golden the refactor must preserve.
"""

from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
from PIL import Image

# Ensure src on path when run directly.
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from phantomatte.application.settings import DEFAULT_COLOR_TARGETS  # noqa: E402
from phantomatte.four_bg_fit import srgb_to_linear, linear_to_srgb, fit_from_images  # noqa: E402

GOLDEN_DIR = Path(__file__).resolve().parent / "golden"

H, W = 64, 64


def _hex_to_rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64)


def build_truth() -> np.ndarray:
    """Known foreground RGBA (uint8). Center object, pure-zero-alpha border so the
    border_mask picks up the clean background colour in each variant."""
    rng = np.random.default_rng(20260602)
    rgba = np.zeros((H, W, 4), dtype=np.uint8)

    # Foreground colour: a smooth horizontal gradient (deterministic).
    xx = np.linspace(0, 255, W)
    yy = np.linspace(0, 255, H)
    r = np.clip(xx[None, :] * np.ones((H, 1)), 0, 255)
    g = np.clip(yy[:, None] * np.ones((1, W)), 0, 255)
    b = np.full((H, W), 128.0)
    rgba[..., 0] = r.astype(np.uint8)
    rgba[..., 1] = g.astype(np.uint8)
    rgba[..., 2] = b.astype(np.uint8)

    # Alpha: 0 on the border, a varied non-trivial ramp + translucent patch inside.
    alpha = np.zeros((H, W), dtype=np.float64)
    inner = slice(12, 52)
    ramp = np.linspace(0.2, 1.0, 40)[None, :] * np.ones((40, 1))
    alpha[inner, inner] = ramp
    # translucent window in the middle
    alpha[24:40, 24:40] = 0.45
    # a touch of noise so it isn't perfectly smooth (still deterministic)
    alpha[inner, inner] += rng.uniform(-0.03, 0.03, size=(40, 40))
    alpha = np.clip(alpha, 0.0, 1.0)
    rgba[..., 3] = (alpha * 255).astype(np.uint8)
    return rgba


def composite_over_bg_linear(truth: np.ndarray, bg_rgb: np.ndarray) -> np.ndarray:
    """observed = fg*alpha + bg*(1-alpha), computed in linear light, returned sRGB uint8."""
    fg_lin = srgb_to_linear(truth[..., :3].astype(np.float64))
    a = (truth[..., 3:4].astype(np.float64)) / 255.0
    bg_lin = srgb_to_linear(bg_rgb.reshape(1, 1, 3))
    obs_lin = fg_lin * a + bg_lin * (1.0 - a)
    obs_srgb = linear_to_srgb(obs_lin)
    return (np.clip(obs_srgb, 0, 1) * 255).astype(np.uint8)


def main() -> None:
    GOLDEN_DIR.mkdir(parents=True, exist_ok=True)
    truth = build_truth()
    Image.fromarray(truth, "RGBA").save(GOLDEN_DIR / "truth_rgba.png")

    variant_paths: dict[str, Path] = {}
    for target in DEFAULT_COLOR_TARGETS:
        bg = _hex_to_rgb(target.hex)
        obs = composite_over_bg_linear(truth, bg)
        p = GOLDEN_DIR / f"var_{target.key}.png"
        Image.fromarray(obs, "RGB").save(p)
        variant_paths[target.key] = p

    out = fit_from_images(
        image_paths=variant_paths,
        save_dir=GOLDEN_DIR / "_scratch",
        output_stem="expected",
        save_checker_preview=False,
        save_blue_preview=False,
        save_fit_error_map=False,
    )
    # Promote the canonical outputs to stable golden names.
    Image.open(out.rgba_path).save(GOLDEN_DIR / "expected_rgba.png")
    Image.open(out.alpha_path).save(GOLDEN_DIR / "expected_alpha.png")

    print(f"Golden fixtures written to {GOLDEN_DIR}")
    for k, p in variant_paths.items():
        print(f"  variant {k}: {p.name}")
    print("  expected_rgba.png, expected_alpha.png")


if __name__ == "__main__":
    main()
