"""Shipped deterministic fakes (production-importable).

Used by the composition root under PHANTOMATTE_PROVIDER=fake and by the test
suite. NOT test-only code — lives in the package so production wiring can import
it without reaching into tests/.
"""

from __future__ import annotations

import numpy as np

from ..domain.compositing import linear_to_srgb, srgb_to_linear
from ..domain.models import (
    ColorClassification,
    ColorTarget,
    PreWhitenResult,
    RasterImage,
    RecolorResult,
)


def _hex_to_rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64)


class ScriptedClassifier:
    """Returns a preconfigured ColorClassification regardless of input."""

    def __init__(self, classification: ColorClassification) -> None:
        self._classification = classification

    def classify(self, image: RasterImage) -> ColorClassification:
        return self._classification


class DeterministicEditor:
    """Offline editor that analytically composites a known RGBA truth over each
    target background (linear-light), so the downstream solve recovers the known
    alpha. ``pre_whiten`` preserves/produces alpha.
    """

    def __init__(self, model: str = "fake-editor") -> None:
        self.model = model

    def pre_whiten(
        self,
        image: RasterImage,
        *,
        has_translucid_object: bool,
        is_graphic_design: bool,
    ) -> PreWhitenResult:
        # Preserve alpha if present; otherwise synthesize a full-opaque alpha so
        # downstream RGBA invariants hold.
        px = image.pixels
        if px.shape[-1] == 4:
            out = px.copy()
        else:
            h, w = px.shape[:2]
            alpha = np.full((h, w, 1), 255, dtype=np.uint8)
            out = np.concatenate([px, alpha], axis=-1)
        return PreWhitenResult(image=RasterImage(pixels=out), prompt="fake-prewhiten", model=self.model)

    def recolor(
        self,
        image: RasterImage,
        *,
        predominant_color: str,
        target: ColorTarget,
        is_design: bool,
    ) -> RecolorResult:
        px = image.pixels
        if px.shape[-1] == 4:
            fg = px[..., :3].astype(np.float64)
            a = px[..., 3:4].astype(np.float64) / 255.0
        else:
            fg = px.astype(np.float64)
            a = np.ones((*px.shape[:2], 1), dtype=np.float64)
        fg_lin = srgb_to_linear(fg)
        bg_lin = srgb_to_linear(_hex_to_rgb(target.hex).reshape(1, 1, 3))
        obs_lin = fg_lin * a + bg_lin * (1.0 - a)
        obs = (np.clip(linear_to_srgb(obs_lin), 0, 1) * 255).astype(np.uint8)
        return RecolorResult(
            image=RasterImage(pixels=obs),
            prompt=f"fake-recolor-{target.key}",
            color_key=target.key,
            color_hex=target.hex,
            model=self.model,
        )


class FakeSink:
    """ArtifactSinkPort spy that records calls in memory (no disk writes)."""

    def __init__(self) -> None:
        self.json_calls: list[tuple[str, dict]] = []
        self.image_calls: list[str] = []

    def record_json(self, key: str, payload: dict) -> None:
        self.json_calls.append((key, payload))

    def record_image(self, key: str, image: RasterImage) -> None:
        self.image_calls.append(key)
