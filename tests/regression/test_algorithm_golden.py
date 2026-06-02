"""A1 — algorithm golden.

Pins the numerics of the 4-background alpha solve. Two guarantees:

1. RECOVERY: the solver recovers the known foreground alpha from analytically
   composited variants within tolerance (proves the math is meaningful, not just
   self-consistent).
2. SNAPSHOT: fit_from_images output matches the committed golden PNGs. After the
   Phase B extraction this becomes the behavior-preservation gate (the refactor
   must reproduce these bytes; see test_compositing_equivalence in Wave 1).

Fixtures are produced by tests/fixtures/_generate_golden.py.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from phantomatte.application.settings import DEFAULT_COLOR_TARGETS
from phantomatte.four_bg_fit import fit_from_images

GOLDEN = Path(__file__).resolve().parents[1] / "fixtures" / "golden"


def _variant_paths() -> dict[str, Path]:
    return {t.key: GOLDEN / f"var_{t.key}.png" for t in DEFAULT_COLOR_TARGETS}


def test_golden_fixtures_exist():
    assert (GOLDEN / "truth_rgba.png").exists()
    assert (GOLDEN / "expected_rgba.png").exists()
    assert (GOLDEN / "expected_alpha.png").exists()
    for t in DEFAULT_COLOR_TARGETS:
        assert (GOLDEN / f"var_{t.key}.png").exists(), t.key


def test_solver_recovers_known_alpha(tmp_path):
    out = fit_from_images(
        image_paths=_variant_paths(),
        save_dir=tmp_path,
        output_stem="run",
        save_checker_preview=False,
        save_blue_preview=False,
        save_fit_error_map=False,
    )
    recovered = np.asarray(Image.open(out.alpha_path).convert("L"), dtype=np.float64) / 255.0
    truth = np.asarray(Image.open(GOLDEN / "truth_rgba.png"), dtype=np.float64)[..., 3] / 255.0

    # Interior region (border is alpha==0 by construction and trivially correct).
    inner = (slice(12, 52), slice(12, 52))
    err = np.abs(recovered[inner] - truth[inner])
    # The solve is least-squares over quantized 8-bit observations; a few % MAE is
    # expected. Assert it is genuinely tracking the gradient, not constant.
    assert err.mean() < 0.05, f"mean alpha error too high: {err.mean()}"
    assert recovered[inner].std() > 0.1, "recovered alpha is suspiciously flat"


def test_fit_output_matches_golden_snapshot(tmp_path):
    out = fit_from_images(
        image_paths=_variant_paths(),
        save_dir=tmp_path,
        output_stem="run",
        save_checker_preview=False,
        save_blue_preview=False,
        save_fit_error_map=False,
    )
    got_rgba = np.asarray(Image.open(out.rgba_path).convert("RGBA"), dtype=np.int16)
    got_alpha = np.asarray(Image.open(out.alpha_path).convert("L"), dtype=np.int16)
    exp_rgba = np.asarray(Image.open(GOLDEN / "expected_rgba.png").convert("RGBA"), dtype=np.int16)
    exp_alpha = np.asarray(Image.open(GOLDEN / "expected_alpha.png").convert("L"), dtype=np.int16)

    assert got_rgba.shape == exp_rgba.shape
    # Snapshot of the CURRENT algorithm: must be bit-identical on the same inputs.
    assert np.array_equal(got_alpha, exp_alpha), "alpha drifted from golden snapshot"
    assert np.array_equal(got_rgba, exp_rgba), "rgba drifted from golden snapshot"
