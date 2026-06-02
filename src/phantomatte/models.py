"""Legacy path-based result VO for the PIL shim (four_bg_fit.fit_from_images).

The domain-side, array-based counterpart is phantomatte.domain.models.SolveOutput.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(slots=True)
class FitOutputs:
    rgba_path: Path
    alpha_path: Path
    checker_preview_path: Path | None
    blue_preview_path: Path | None
    fit_error_map_path: Path | None
    estimated_backgrounds: dict[str, list[int]]

    def to_dict(self) -> dict:
        return {
            "rgba_path": str(self.rgba_path),
            "alpha_path": str(self.alpha_path),
            "checker_preview_path": str(self.checker_preview_path) if self.checker_preview_path else None,
            "blue_preview_path": str(self.blue_preview_path) if self.blue_preview_path else None,
            "fit_error_map_path": str(self.fit_error_map_path) if self.fit_error_map_path else None,
            "estimated_backgrounds": self.estimated_backgrounds,
        }
