from __future__ import annotations

from dataclasses import dataclass, asdict
from pathlib import Path


@dataclass(slots=True)
class ColorDetectionResult:
    color_name: str
    model: str
    prompt: str
    tool_name: str
    raw_arguments: dict
    is_graphic_design: bool = False
    is_background_a_solid_color: bool = False
    has_translucid_object: bool = False
    response_id: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass(slots=True)
class GeminiEditResult:
    color_key: str
    color_hex: str
    prompt: str
    output_path: Path
    model: str

    def to_dict(self) -> dict:
        data = asdict(self)
        data["output_path"] = str(self.output_path)
        return data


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
