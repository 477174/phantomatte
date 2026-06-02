"""Pure domain value objects (arrays only — no Path/IO)."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True, slots=True)
class RasterImage:
    """Format-agnostic in-memory image: (H, W, 3) or (H, W, 4) uint8 array."""

    pixels: np.ndarray

    @property
    def size(self) -> tuple[int, int]:
        """(width, height) — matches PIL's Image.size convention."""
        h, w = self.pixels.shape[:2]
        return (w, h)

    @property
    def has_alpha(self) -> bool:
        return self.pixels.ndim == 3 and self.pixels.shape[-1] == 4


@dataclass(frozen=True, slots=True)
class ColorClassification:
    """Result of color/flag classification (provider-agnostic)."""

    color_name: str
    is_graphic_design: bool = False
    is_background_a_solid_color: bool = False
    has_translucid_object: bool = False


@dataclass(frozen=True, slots=True)
class ColorTarget:
    """A recolor background target. Only ``hex`` reaches the prompt; ``key`` is a
    filename/artifact tag only."""

    key: str
    hex: str


@dataclass(frozen=True, slots=True)
class RecolorResult:
    """Editor recolor output + the assembled prompt (so callers can record it
    without re-deriving prompt logic)."""

    image: "RasterImage"
    prompt: str
    color_key: str
    color_hex: str
    model: str


@dataclass(frozen=True, slots=True)
class PreWhitenResult:
    """Editor pre-whiten output + the assembled prompt."""

    image: "RasterImage"
    prompt: str
    model: str


@dataclass(frozen=True, slots=True)
class SolveOutput:
    """Result of the pure 4-background compositing solve.

    Array-only; the PIL shim / adapters turn these into files. This is the
    domain-side counterpart of the legacy path-based ``models.FitOutputs``.
    """

    rgba8: np.ndarray              # (H, W, 4) uint8
    alpha: np.ndarray              # (H, W) uint8
    residual: np.ndarray           # (H, W) float — least-squares RMS per pixel
    estimated_backgrounds: dict[str, list[int]]


@dataclass(frozen=True, slots=True)
class ExtractionResult:
    """End-to-end result of alpha extraction for a single image."""

    rgba: RasterImage
    alpha: RasterImage
    estimated_backgrounds: dict[str, list[int]]
    classification: ColorClassification
    checker_preview: RasterImage | None = None
    blue_preview: RasterImage | None = None
    fit_error_map: RasterImage | None = None
