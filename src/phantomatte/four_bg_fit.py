"""PIL shim over the pure domain solve (phantomatte.domain.compositing).

Loads/aligns/saves with PIL; delegates the math to the array-only domain core.
Output is byte-identical to the pre-refactor implementation (guarded by the A1
golden snapshot).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from .domain import compositing
from .domain.compositing import (  # re-exported for backwards-compatible imports
    border_mask,
    composite_rgba_over_bg,
    linear_to_srgb,
    make_checkerboard,
    srgb_to_linear,
)
from .models import FitOutputs

EXPECTED_KEYS = ("light_gray", "dark_gray", "green", "pink")

__all__ = [
    "EXPECTED_KEYS",
    "srgb_to_linear",
    "linear_to_srgb",
    "border_mask",
    "make_checkerboard",
    "composite_rgba_over_bg",
    "fit_from_images",
]


def fit_from_images(
    image_paths: dict[str, Path],
    save_dir: Path,
    output_stem: str,
    save_checker_preview: bool = True,
    save_blue_preview: bool = True,
    save_fit_error_map: bool = True,
) -> FitOutputs:
    missing = [k for k in EXPECTED_KEYS if k not in image_paths]
    if missing:
        raise ValueError(f"Missing required recolor images: {missing}")

    images = []
    sizes = []
    for key in EXPECTED_KEYS:
        img = Image.open(image_paths[key]).convert("RGB")
        images.append(np.array(img))
        sizes.append(img.size)

    target_w, target_h = sizes[0]
    resized = []
    for im in images:
        pil = Image.fromarray(im)
        if pil.size != (target_w, target_h):
            pil = pil.resize((target_w, target_h), Image.Resampling.LANCZOS)
        resized.append(np.array(pil))

    out = compositing.solve(np.stack(resized, axis=0), keys=EXPECTED_KEYS)
    rgba8 = out.rgba8
    h, w = rgba8.shape[:2]
    residual = out.residual

    save_dir.mkdir(parents=True, exist_ok=True)

    rgba_path = save_dir / f"{output_stem}.png"
    alpha_path = save_dir / f"{output_stem}__alpha.png"
    checker_path = save_dir / f"{output_stem}__checker.png" if save_checker_preview else None
    blue_path = save_dir / f"{output_stem}__blue.png" if save_blue_preview else None
    fit_error_path = save_dir / f"{output_stem}__fit_error.png" if save_fit_error_map else None

    Image.fromarray(rgba8, "RGBA").save(rgba_path)
    Image.fromarray(out.alpha, "L").save(alpha_path)

    if checker_path is not None:
        checker = make_checkerboard(h, w, size=32)
        rgb = rgba8[..., :3].astype(np.float32) / 255.0
        a = rgba8[..., 3:4].astype(np.float32) / 255.0
        checker_preview = rgb * a + (checker.astype(np.float32) / 255.0) * (1 - a)
        checker_preview = (np.clip(checker_preview, 0, 1) * 255).astype(np.uint8)
        Image.fromarray(checker_preview, "RGB").save(checker_path)

    if blue_path is not None:
        blue_preview = composite_rgba_over_bg(rgba8, [85, 135, 230])
        Image.fromarray(blue_preview, "RGB").save(blue_path)

    if fit_error_path is not None:
        res_norm = residual / max(float(residual.max()), 1e-9)
        Image.fromarray((res_norm * 255).astype(np.uint8), "L").save(fit_error_path)

    return FitOutputs(
        rgba_path=rgba_path,
        alpha_path=alpha_path,
        checker_preview_path=checker_path,
        blue_preview_path=blue_path,
        fit_error_map_path=fit_error_path,
        estimated_backgrounds=out.estimated_backgrounds,
    )
