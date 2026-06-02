"""PipelineSettings — pure configuration value object (no env, no IO)."""
from __future__ import annotations

from dataclasses import dataclass, field

from ..domain.models import ColorTarget

DEFAULT_COLOR_TARGETS: tuple[ColorTarget, ...] = (
    ColorTarget("light_gray", "#d8d8d8"),
    ColorTarget("dark_gray", "#2A2A2A"),
    ColorTarget("green", "#00b45a"),
    ColorTarget("pink", "#f26fb0"),
)


@dataclass(frozen=True, slots=True)
class PipelineSettings:
    color_targets: tuple[ColorTarget, ...] = DEFAULT_COLOR_TARGETS
    save_blue_preview: bool = True
    save_checker_preview: bool = True
    save_fit_error_map: bool = True
    supported_extensions: tuple[str, ...] = (".png", ".jpg", ".jpeg", ".webp")
