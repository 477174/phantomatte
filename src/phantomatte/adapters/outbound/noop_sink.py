"""NoopSink — ArtifactSinkPort null object (zero IO). Default for library use."""

from __future__ import annotations

from ...domain.models import RasterImage


class NoopSink:
    def record_json(self, key: str, payload: dict) -> None:
        return None

    def record_image(self, key: str, image: RasterImage) -> None:
        return None
