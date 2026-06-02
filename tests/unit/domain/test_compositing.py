"""B1/B4 — pure domain compositing solve (arrays only, no PIL/Path)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from phantomatte.application.settings import DEFAULT_COLOR_TARGETS
from phantomatte.domain import compositing
from phantomatte.domain.errors import FitError
from phantomatte.domain.models import SolveOutput

GOLDEN = Path(__file__).resolve().parents[2] / "fixtures" / "golden"


def _golden_stack() -> np.ndarray:
    imgs = []
    for t in DEFAULT_COLOR_TARGETS:
        im = Image.open(GOLDEN / f"var_{t.key}.png").convert("RGB")
        imgs.append(np.asarray(im, dtype=np.uint8))
    return np.stack(imgs, axis=0)  # (K,H,W,3)


# ---------- B1: solve contract ----------


def test_solve_returns_solveoutput_with_array_fields():
    out = compositing.solve(_golden_stack())
    assert isinstance(out, SolveOutput)
    h, w = 64, 64
    assert out.rgba8.shape == (h, w, 4) and out.rgba8.dtype == np.uint8
    assert out.alpha.shape == (h, w) and out.alpha.dtype == np.uint8
    assert out.residual.shape == (h, w)
    assert set(out.estimated_backgrounds.keys()) == {t.key for t in DEFAULT_COLOR_TARGETS}


def test_solve_recovers_known_alpha():
    out = compositing.solve(_golden_stack())
    recovered = out.alpha.astype(np.float64) / 255.0
    truth = np.asarray(Image.open(GOLDEN / "truth_rgba.png"), dtype=np.float64)[..., 3] / 255.0
    inner = (slice(12, 52), slice(12, 52))
    assert np.abs(recovered[inner] - truth[inner]).mean() < 0.05
    assert recovered[inner].std() > 0.1


def test_solve_matches_legacy_snapshot():
    out = compositing.solve(_golden_stack())
    exp_alpha = np.asarray(Image.open(GOLDEN / "expected_alpha.png").convert("L"), dtype=np.int16)
    exp_rgba = np.asarray(Image.open(GOLDEN / "expected_rgba.png").convert("RGBA"), dtype=np.int16)
    assert np.array_equal(out.alpha.astype(np.int16), exp_alpha)
    assert np.array_equal(out.rgba8.astype(np.int16), exp_rgba)


# ---------- B4: NEW edge-case specifications (not characterization) ----------


def test_solve_rejects_wrong_band_count():
    with pytest.raises(FitError):
        compositing.solve(np.zeros((3, 8, 8, 3), dtype=np.uint8))


def test_solve_all_transparent_input_is_finite():
    # 4 identical backgrounds => no foreground => alpha ~ 0 everywhere, no NaN/inf.
    stack = np.stack([np.full((16, 16, 3), 200, np.uint8) for _ in range(4)], axis=0)
    out = compositing.solve(stack)
    assert np.isfinite(out.rgba8).all()
    assert np.isfinite(out.residual).all()
    assert out.alpha.max() <= 5  # essentially transparent


def test_solve_handles_single_pixel_without_nan():
    stack = np.stack([np.full((1, 1, 3), c, np.uint8) for c in (216, 42, 100, 200)], axis=0)
    out = compositing.solve(stack)
    assert out.alpha.shape == (1, 1)
    assert np.isfinite(out.rgba8).all()
    assert not np.isnan(out.residual).any()


def test_solve_resizes_mismatched_variants():
    base = [
        np.asarray(Image.open(GOLDEN / f"var_{t.key}.png").convert("RGB"), np.uint8)
        for t in DEFAULT_COLOR_TARGETS
    ]
    # Shrink one variant; solve must reconcile sizes rather than crash.
    odd = np.asarray(Image.fromarray(base[1]).resize((32, 32)), np.uint8)
    out = compositing.solve_images(
        [base[0], odd, base[2], base[3]], keys=[t.key for t in DEFAULT_COLOR_TARGETS]
    )
    assert out.alpha.shape == base[0].shape[:2]
