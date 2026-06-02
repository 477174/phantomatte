"""Pure 4-background compositing solve.

Extracted verbatim (operation order preserved) from the original
``four_bg_fit.py`` so that the PIL shim produces byte-identical output. Operates
on numpy arrays only — no PIL, no Path, no IO.
"""
from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from .errors import FitError
from .models import RasterImage, SolveOutput

EXPECTED_BAND_COUNT = 4


def srgb_to_linear(x: np.ndarray) -> np.ndarray:
    x = x / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def border_mask(h: int, w: int) -> np.ndarray:
    m = np.zeros((h, w), dtype=bool)
    m[: h // 8, :] = True
    m[: 7 * h // 8, : w // 10] = True
    m[: 7 * h // 8, -w // 10 :] = True
    m[-h // 8 :, :] = False
    m[-h // 4 :, -w // 6 :] = False
    return m


def make_checkerboard(h: int, w: int, size: int = 32) -> np.ndarray:
    yy, xx = np.indices((h, w))
    board = ((xx // size + yy // size) % 2).astype(np.uint8)
    c1 = np.array([230, 230, 230], dtype=np.uint8)
    c2 = np.array([185, 185, 185], dtype=np.uint8)
    return np.where(board[..., None] == 0, c1, c2)


def composite_rgba_over_bg(rgba: np.ndarray, bg_rgb: list[int] | tuple[int, int, int]) -> np.ndarray:
    rgb = rgba[..., :3].astype(np.float32) / 255.0
    a = rgba[..., 3:4].astype(np.float32) / 255.0
    bg = np.asarray(bg_rgb, dtype=np.float32).reshape(1, 1, 3) / 255.0
    out = rgb * a + bg * (1 - a)
    return (np.clip(out, 0, 1) * 255).astype(np.uint8)


def _nearest_resize(im: np.ndarray, target_h: int, target_w: int) -> np.ndarray:
    """Pure-numpy nearest-neighbour resize for the mismatched-size edge case.

    The normal (equal-size) flow never hits this; the legacy LANCZOS resize lives
    in the PIL shim and is what the byte-equal golden exercises.
    """
    h, w = im.shape[:2]
    if (h, w) == (target_h, target_w):
        return im
    ys = (np.arange(target_h) * h / target_h).astype(np.int64)
    xs = (np.arange(target_w) * w / target_w).astype(np.int64)
    return im[ys][:, xs]


def solve(stack: np.ndarray, keys: Sequence[str] | None = None) -> SolveOutput:
    """Solve the compositing equation over a stack of K equal-size observations.

    Args:
        stack: (K, H, W, 3) uint8 array of the K observed background variants.
        keys: optional names for each band (used in estimated_backgrounds);
              defaults to the 4 canonical keys.
    """
    if stack.ndim != 4 or stack.shape[0] != EXPECTED_BAND_COUNT or stack.shape[-1] != 3:
        raise FitError(
            f"solve expects a (4, H, W, 3) uint8 stack, got shape {stack.shape!r}"
        )
    if keys is None:
        keys = ("light_gray", "dark_gray", "green", "pink")
    if len(keys) != stack.shape[0]:
        raise FitError(f"keys length {len(keys)} != band count {stack.shape[0]}")

    imgs = stack
    k_count, h, w, _ = imgs.shape

    mask = border_mask(h, w)
    if not mask.any():
        # Tiny images (e.g. 1x1) produce an empty border mask; fall back to the
        # whole image so np.median never sees an empty slice (NEW spec, B4).
        mask = np.ones((h, w), dtype=bool)
    bg_rgb = np.array([np.median(im[mask], axis=0) for im in imgs], dtype=np.float64)

    imgs_lin = srgb_to_linear(imgs.astype(np.float64))
    bg_lin = srgb_to_linear(bg_rgb)

    rows = []
    for k in range(k_count):
        for c in range(3):
            row = np.zeros(4, dtype=np.float64)
            row[c] = 1.0
            row[3] = -bg_lin[k, c]
            rows.append(row)
    a_matrix = np.array(rows, dtype=np.float64)
    pinv = np.linalg.pinv(a_matrix)

    flat = imgs_lin.transpose(1, 2, 0, 3).reshape(-1, k_count, 3)
    y = np.empty((h * w, k_count * 3), dtype=np.float64)
    for k in range(k_count):
        for c in range(3):
            y[:, k * 3 + c] = flat[:, k, c] - bg_lin[k, c]

    x = y @ pinv.T
    c_premul = x[:, :3]
    alpha = x[:, 3]

    alpha_clipped = np.clip(alpha, 0.0, 1.0)
    eps = 1e-6
    f_rgb = np.zeros_like(c_premul)
    valid = alpha > eps
    f_rgb[valid] = c_premul[valid] / alpha[valid, None]
    f_rgb = np.clip(f_rgb, 0.0, 1.0)

    y_hat = x @ a_matrix.T
    residual = np.sqrt(np.mean((y - y_hat) ** 2, axis=1)).reshape(h, w)

    rgba = np.dstack([
        linear_to_srgb(f_rgb).reshape(h, w, 3),
        alpha_clipped.reshape(h, w, 1),
    ])
    rgba8 = (np.clip(rgba, 0, 1) * 255).astype(np.uint8)
    alpha8 = (alpha_clipped.reshape(h, w) * 255).astype(np.uint8)

    estimated_backgrounds = {
        key: [int(v) for v in bg_rgb[idx].tolist()]
        for idx, key in enumerate(keys)
    }

    return SolveOutput(
        rgba8=rgba8,
        alpha=alpha8,
        residual=residual,
        estimated_backgrounds=estimated_backgrounds,
    )


def render_checker_preview(rgba8: np.ndarray) -> np.ndarray:
    h, w = rgba8.shape[:2]
    checker = make_checkerboard(h, w, size=32)
    rgb = rgba8[..., :3].astype(np.float32) / 255.0
    a = rgba8[..., 3:4].astype(np.float32) / 255.0
    out = rgb * a + (checker.astype(np.float32) / 255.0) * (1 - a)
    return (np.clip(out, 0, 1) * 255).astype(np.uint8)


def render_blue_preview(rgba8: np.ndarray) -> np.ndarray:
    return composite_rgba_over_bg(rgba8, [85, 135, 230])


def render_fit_error_map(residual: np.ndarray) -> np.ndarray:
    res_norm = residual / max(float(residual.max()), 1e-9)
    return (res_norm * 255).astype(np.uint8)


def solve_rasters(images: Sequence[RasterImage], keys: Sequence[str] | None = None) -> SolveOutput:
    """Solve from RasterImage variants (RGB/RGBA), dropping any alpha channel."""
    return solve_images([im.pixels[..., :3] for im in images], keys=keys)


def rgba_to_raster(out: SolveOutput) -> RasterImage:
    """Lift a SolveOutput's RGBA result into a RasterImage."""
    return RasterImage(pixels=out.rgba8)


def solve_images(images: Sequence[np.ndarray], keys: Sequence[str] | None = None) -> SolveOutput:
    """Solve from a list of per-band RGB arrays that may differ in size.

    Aligns to the first image's size via nearest-neighbour (edge-case path), then
    delegates to :func:`solve`. The byte-equal golden uses equal-size inputs and
    never resizes here.
    """
    if not images:
        raise FitError("solve_images requires at least one image")
    target_h, target_w = images[0].shape[:2]
    aligned = [_nearest_resize(np.asarray(im), target_h, target_w) for im in images]
    return solve(np.stack(aligned, axis=0), keys=keys)
