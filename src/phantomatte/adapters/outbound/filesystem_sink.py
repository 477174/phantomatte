"""FilesystemArtifactSink — ArtifactSinkPort writing JSON + PNG debug artifacts."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

from ...domain.models import RasterImage


class FilesystemArtifactSink:
    def __init__(self, base_dir: Path) -> None:
        self._base = Path(base_dir)
        self._base.mkdir(parents=True, exist_ok=True)

    def record_json(self, key: str, payload: dict) -> None:
        path = self._base / f"{key}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)

    def record_image(self, key: str, image: RasterImage) -> None:
        path = self._base / f"{key}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        mode = "RGBA" if image.has_alpha else "RGB"
        Image.fromarray(np.ascontiguousarray(image.pixels), mode).save(path)
