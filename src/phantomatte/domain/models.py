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
class SolveOutput:
    """Result of the pure 4-background compositing solve.

    Array-only; the PIL shim / adapters turn these into files. This is the
    domain-side counterpart of the legacy path-based ``models.FitOutputs``.
    """

    rgba8: np.ndarray              # (H, W, 4) uint8
    alpha: np.ndarray              # (H, W) uint8
    residual: np.ndarray           # (H, W) float — least-squares RMS per pixel
    estimated_backgrounds: dict[str, list[int]]
