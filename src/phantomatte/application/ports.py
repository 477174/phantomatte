"""Ports (interfaces) owned by the application core.

Adapters implement these; the core depends only on them. Structural typing via
Protocol — adapters need not inherit.
"""

from __future__ import annotations

from typing import Protocol

from ..domain.models import (
    ColorClassification,
    ColorTarget,
    PreWhitenResult,
    RasterImage,
    RecolorResult,
)


class ColorClassifierPort(Protocol):
    def classify(self, image: RasterImage) -> ColorClassification: ...


class ImageEditorPort(Protocol):
    def pre_whiten(
        self,
        image: RasterImage,
        *,
        has_translucid_object: bool,
        is_graphic_design: bool,
    ) -> PreWhitenResult: ...

    def recolor(
        self,
        image: RasterImage,
        *,
        predominant_color: str,
        target: ColorTarget,
        is_design: bool,
    ) -> RecolorResult: ...


class ImageCodecPort(Protocol):
    def decode(self, data: bytes) -> RasterImage: ...
    def encode(self, image: RasterImage, fmt: str = "PNG") -> bytes: ...


class ArtifactSinkPort(Protocol):
    def record_json(self, key: str, payload: dict) -> None: ...
    def record_image(self, key: str, image: RasterImage) -> None: ...


class ClockPort(Protocol):
    def now_utc_stamp(self) -> str: ...


class IdPort(Protocol):
    def new_run_id(self) -> str: ...
